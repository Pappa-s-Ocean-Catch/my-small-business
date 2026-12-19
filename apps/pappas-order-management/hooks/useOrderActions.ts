import { appDialog as Alert } from '@/lib/app-dialog';
import { useEffect, useState } from 'react';

import type { Order, OrderStatus, PaymentStatus } from '@my-small-business/types';
import { updateOrderStatus, updatePaymentStatus, getOrder, notifyDeliveryReady } from '@/lib/orders';
import { formatPrinterError, isSimulatorPrinter, type SavedPrinter } from '@/lib/escpos-printer';
import type { PrinterImageSource } from '@/lib/printer-image';
import { buildSectionPrintJobs, getSectionPrintTickets, getSectionRoutingDebugLabel, resolvePrinterForSection, shouldSkipPrintForSection } from '@/lib/printer-routing';
import { loadAppSettings, type AppSettings } from '@/lib/settings';
import { autoOpenCashDrawerIfEligible } from '@/lib/cash-drawer-dispatch';
import { formatSmartpayError, isSmartpayPaired, processSmartpayCardPayment } from '@/lib/smartpay';
import { enqueuePreparedPrintJobs, waitForPrintJobs } from '@/lib/print-queue';
import { supabase } from '@/lib/supabase';
import { buildStaffAuthorizationHeader } from '@/lib/pos-api-auth';
import { getApiUrl } from '@/utils/orderUtils';

const CLOSED_ORDER_STATUSES: OrderStatus[] = ['completed', 'cancelled'];

export const useOrderActions = (
  appSettings: AppSettings,
  loadOrders: () => Promise<void>,
  onOrderUpdated?: (order: Order) => void
) => {
  const [updatingStatus, setUpdatingStatus] = useState<string | null>(null);
  const [printingOrderId, setPrintingOrderId] = useState<string | null>(null);
  const [simulatorOrder, setSimulatorOrder] = useState<Order | null>(null);
  const [showSimulator, setShowSimulator] = useState(false);
  const [printImageUri, setPrintImageUri] = useState<string | null>(null);
  const [printImageUris, setPrintImageUris] = useState<string[]>([]);
  const [printImageLabels, setPrintImageLabels] = useState<string[]>([]);
  const [smartpayPaired, setSmartpayPaired] = useState(false);
  const [smartpayProcessingOrderId, setSmartpayProcessingOrderId] = useState<string | null>(null);

  const getEffectiveSettings = async (): Promise<AppSettings> => {
    try {
      return await loadAppSettings();
    } catch {
      return appSettings;
    }
  };

  useEffect(() => {
    let mounted = true;
    const refreshSmartpayPaired = () => {
      isSmartpayPaired()
        .then((paired) => {
          if (mounted) setSmartpayPaired(paired);
        })
        .catch(() => {
          if (mounted) setSmartpayPaired(false);
        });
    };

    refreshSmartpayPaired();
    const id = setInterval(refreshSmartpayPaired, 10000);

    return () => {
      mounted = false;
      clearInterval(id);
    };
  }, []);

  const refreshLatestOrder = async (order: Order): Promise<Order | null> => {
    const latestResult = await getOrder(order.id);
    if (latestResult.data) {
      if (onOrderUpdated) {
        onOrderUpdated(latestResult.data);
      }
      return latestResult.data;
    }

    if (latestResult.error) {
      Alert.alert('Order refresh failed', latestResult.error);
    }

    return null;
  };

  const triggerOrderStatusEmail = async (orderId: string, status: string) => {
    if (!process.env.EXPO_PUBLIC_API_URL) {
      console.warn('[OrderActions] EXPO_PUBLIC_API_URL is not configured; skipping status email.');
      return;
    }
    try {
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !session?.access_token) {
        console.warn('[OrderActions] Missing authenticated session; skipping status email.');
        return;
      }

      const response = await fetch(getApiUrl('/api/pos/orders/status-email'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...buildStaffAuthorizationHeader(session.access_token),
        },
        body: JSON.stringify({ orderId, status }),
      });
      if (!response.ok) {
        const text = await response.text();
        console.error('[OrderActions] Failed to send status email:', response.status, text);
      }
    } catch (error) {
      console.error('[OrderActions] Error sending status email:', error);
    }
  };

  const handleStatusUpdate = async (order: Order, newStatus: OrderStatus) => {
    try {
      setUpdatingStatus(order.id);

      let latestOrder = order;
      if (newStatus === 'completed') {
        const latestResult = await getOrder(order.id);
        if (latestResult.data) {
          latestOrder = latestResult.data;
          if (onOrderUpdated) {
            onOrderUpdated(latestResult.data);
          }
        } else if (latestResult.error) {
          console.warn('[OrderActions] Failed to refresh order before completion:', latestResult.error);
        }
      }

      if (newStatus === 'completed' && latestOrder.payment_status === 'pending') {
        Alert.alert('Complete Order', 'Select payment method', [
          {
            text: 'Card',
            onPress: async () => completeOrderWithPayment(latestOrder, 'Card'),
          },
          {
            text: 'Cash',
            onPress: async () => completeOrderWithPayment(latestOrder, 'Cash'),
          },
          { text: 'Cancel', style: 'cancel', onPress: () => setUpdatingStatus(null) },
        ]);
        return;
      }

      const result = await updateOrderStatus(latestOrder.id, newStatus);
      processUpdateResult(result);
    } catch (error) {
      Alert.alert('Error', 'Failed to update status');
      console.error('Error updating status:', error);
      setUpdatingStatus(null);
    }
  };

  const completeOrderWithPayment = async (order: Order, paymentMethodDetail: 'Card' | 'Cash') => {
    if (paymentMethodDetail === 'Cash') {
      void autoOpenCashDrawerIfEligible('paid', 'Cash', appSettings);
    }
    const result = await updateOrderStatus(order.id, 'completed', 'paid', paymentMethodDetail);
    await processUpdateResult(result);
  };

  const processUpdateResult = async (result: { data: Order | null; error: string | null }) => {
    if (result.error) {
      Alert.alert('Error', result.error);
    } else {
      if (result.data?.order_status === 'ready' && result.data.order_type === 'delivery') {
        const readySync = await notifyDeliveryReady(result.data.id);
        if (!readySync.success) {
          Alert.alert(
            'Shipday sync failed',
            readySync.error || 'Order marked ready locally, but Shipday was not updated.'
          );
        }
      }
      await loadOrders();
      if (onOrderUpdated && result.data) {
        onOrderUpdated(result.data);
      }
      if (result.data?.order_status === 'ready' || result.data?.order_status === 'completed') {
        void triggerOrderStatusEmail(result.data.id, result.data.order_status);
      }
    }
    setUpdatingStatus(null);
  };

  const handlePaymentStatusUpdate = async (
    orderId: string,
    newStatus: PaymentStatus,
    paymentMethodDetail?: string | null,
    options?: { skipAutoOpenCashDrawer?: boolean }
  ) => {
    try {
      setUpdatingStatus(orderId);
      if (
        !options?.skipAutoOpenCashDrawer
        && newStatus === 'paid'
        && paymentMethodDetail?.trim().toLowerCase() === 'cash'
      ) {
        void autoOpenCashDrawerIfEligible('paid', paymentMethodDetail, appSettings);
      }
      const result = await updatePaymentStatus(orderId, newStatus, paymentMethodDetail);
      if (result.error) {
        Alert.alert('Error', result.error);
      } else {
        await loadOrders();
        if (onOrderUpdated && result.data) {
          onOrderUpdated(result.data);
        }
      }
    } catch (error) {
      Alert.alert('Error', 'Failed to update payment status');
      console.error('Error updating payment status:', error);
    } finally {
      setUpdatingStatus(null);
    }
  };

  const handleSmartpayPayment = async (order: Order) => {
    if (order.payment_status === 'paid' || CLOSED_ORDER_STATUSES.includes(order.order_status)) {
      return;
    }

    const paired = await isSmartpayPaired().catch(() => false);
    setSmartpayPaired(paired);
    if (!paired) {
      Alert.alert('SmartPay not paired', 'Pair this POS register with Smartpay before taking SmartPay payments.');
      return;
    }

    try {
      setUpdatingStatus(order.id);
      const latestOrder = await refreshLatestOrder(order);
      if (!latestOrder) {
        return;
      }

      if (latestOrder.payment_status === 'paid') {
        Alert.alert('Already paid', 'This order was already paid on another POS.');
        return;
      }

      if (CLOSED_ORDER_STATUSES.includes(latestOrder.order_status)) {
        Alert.alert('Order already closed', `This order is already ${latestOrder.order_status}. Refreshing the screen now.`);
        await loadOrders();
        return;
      }

      setSmartpayProcessingOrderId(order.id);
      await processSmartpayCardPayment(latestOrder.total);
      const result = await updatePaymentStatus(latestOrder.id, 'paid', 'SmartPay');
      if (result.error) {
        Alert.alert('Payment update failed', result.error);
        return;
      }
      await loadOrders();
      if (onOrderUpdated && result.data) {
        onOrderUpdated(result.data);
      }
    } catch (error) {
      console.error('SmartPay live order payment failed', error);
      Alert.alert('SmartPay payment failed', formatSmartpayError(error));
    } finally {
      setSmartpayProcessingOrderId(null);
      setUpdatingStatus(null);
    }
  };

  const handleQuickAction = async (order: Order, action: string) => {
    const statusMap: Record<string, OrderStatus> = {
      accept: 'confirmed',
      prepare: 'preparing',
      ready: 'ready',
      completed: 'completed',
    };

    const newStatus = statusMap[action];
    if (!newStatus) return;

    await handleStatusUpdate(order, newStatus);
  };

  const handlePrint = async (order: Order, selectedPrinter?: SavedPrinter | null): Promise<boolean> => {
    void order;
    void selectedPrinter;
    Alert.alert('Receipt image unavailable', 'Please wait for the receipt preview to finish preparing.');
    return false;
  };

  const handlePrintImage = async (order: Order, image: PrinterImageSource, selectedPrinter?: SavedPrinter | null, copyType: 'kitchen' | 'customer' = 'kitchen'): Promise<boolean> => {
    try {
      const effectiveSettings = await getEffectiveSettings();
      if (selectedPrinter) {
        if (isSimulatorPrinter(selectedPrinter)) {
          setSimulatorOrder(order);
          const previewUri = image.kind === 'uri' ? image.uri : (image.previewUri ?? null);
          setPrintImageUri(previewUri);
          setPrintImageUris(previewUri ? [previewUri] : []);
          setPrintImageLabels([selectedPrinter.deviceName]);
          setShowSimulator(true);
          return true;
        }
        if (effectiveSettings.printerEnabled) {
          const targetDots = effectiveSettings.printerPaperWidth === '58mm' ? 384 : 576;
          const queuedJobs = enqueuePreparedPrintJobs({
            order,
            source: copyType === 'customer' ? 'customer-copy' : 'manual',
            scope: 'order-actions:manual-image-direct',
            jobs: [{
              copyType,
              image,
              printer: selectedPrinter,
              width: targetDots,
              label: selectedPrinter.deviceName,
            }],
          });
          const queueResult = await waitForPrintJobs(queuedJobs.map((job) => job.id));
          if (!queueResult.success) {
            throw new Error(queueResult.failedJobs[0]?.error || `Print outcome unknown. Check request ${queuedJobs.map((job) => job.id).join(', ')} in the printer journal before retrying.`);
          }
          return true;
        }
        Alert.alert('Printer unavailable', 'Select and enable an image printer before printing.');
        return false;
      }
      const tickets = getSectionPrintTickets(order);
      const jobs = buildSectionPrintJobs(effectiveSettings, order);

      const simulatorJob = jobs.find((job) => !!job.printer && isSimulatorPrinter(job.printer)) || null;
      if (simulatorJob) {
        setSimulatorOrder(order);
        const previewUri = image.kind === 'uri' ? image.uri : (image.previewUri ?? null);
        setPrintImageUri(previewUri);
        setPrintImageUris(previewUri ? [previewUri] : []);
        setPrintImageLabels([simulatorJob.label || getSectionRoutingDebugLabel(effectiveSettings, tickets[0]?.sections[0]?.sectionName || null)]);
        setShowSimulator(true);
        return true;
      }

      const firstPrinterJob = jobs.find((job) => !!job.printer && !isSimulatorPrinter(job.printer)) || null;
      if (!firstPrinterJob) {
        Alert.alert('Printer unavailable', 'Select an image printer before printing.');
        return false;
      }

      if (effectiveSettings.printerEnabled) {
        try {
          const targetDots = effectiveSettings.printerPaperWidth === '58mm' ? 384 : 576;
          const queuedJobs = enqueuePreparedPrintJobs({
            order,
            source: copyType === 'customer' ? 'customer-copy' : 'manual',
            scope: 'order-actions:manual-image-routed',
            jobs: [{
              copyType,
              image,
              printer: firstPrinterJob.printer!,
              width: targetDots,
              label: firstPrinterJob.printer!.deviceName,
            }],
          });
          const queueResult = await waitForPrintJobs(queuedJobs.map((job) => job.id));
          if (!queueResult.success) {
            throw new Error(queueResult.failedJobs[0]?.error || `Print outcome unknown. Check request ${queuedJobs.map((job) => job.id).join(', ')} in the printer journal before retrying.`);
          }
          return true;
        } catch (printerError) {
          console.error('Print image error:', printerError);
          Alert.alert('Printer error', formatPrinterError(printerError));
          return false;
        }
      }

      Alert.alert('Printer unavailable', 'Select and enable an image printer before printing.');
      return false;
    } catch (error) {
      console.error('Print image error:', error);
      Alert.alert('Print error', error instanceof Error ? error.message : 'Print could not be confirmed. Check the printer journal before retrying.');
      return false;
    }
  };

  return {
    updatingStatus,
    printingOrderId,
    setPrintingOrderId,
    simulatorOrder,
    setSimulatorOrder,
    showSimulator,
    setShowSimulator,
    printImageUri,
    setPrintImageUri,
    printImageUris,
    setPrintImageUris,
    printImageLabels,
    setPrintImageLabels,
    smartpayPaired,
    smartpayProcessingOrderId,
    handleStatusUpdate,
    handlePaymentStatusUpdate,
    handleSmartpayPayment,
    handleQuickAction,
    handlePrint,
    handlePrintImage,
  };

};
