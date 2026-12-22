import { normalizeTimeWindowValue } from '@/lib/instore-customer-receipt';
import { appDialog as Alert } from '@/lib/app-dialog';
import { Switch } from '@/components/ui/Switch';
import { ActionButton as Button } from '@/components/ui/ActionButton';
import { SelectionSheet, type SheetSelection } from '@/components/ui/SelectionSheet';
import { PrintJournalList } from '@/components/settings/PrintJournalList';
import { SettingsEditor } from '@/components/settings/SettingsEditor';
import { ChoiceTabs } from '@/components/ui/ChoiceTabs';
import { WorkspaceHeader } from '@/components/ui';
import { useWindowDimensions } from 'react-native';
import { designTokens as t } from '@/lib/redesign';
import { FormField } from '@/components/ui';
import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { ScrollView, StyleSheet, View, Platform, TextInput as NativeTextInput } from 'react-native';
import { Text, Chip } from 'react-native-paper';
import { useRouter } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { DEFAULT_APP_SETTINGS, type CashDrawerPin, type MarketplaceFetchMode, type PrinterSectionAssignment } from '@/lib/settings';
import {
    normalizeMarketplaceCustomServerUrlInput,
    parseMarketplaceCustomServerUrl,
} from '@/lib/marketplace-auto-sync-settings';
import { playNewOrderSound, SOUND_OPTIONS, type SoundId } from '@/lib/sounds';
import { PRINT_SECTION_OPTIONS } from '@/utils/orderUtils';
import { BRAND_COLORS } from '@/utils/brand';
import { usePrintersDiscovery } from 'react-native-esc-pos-printer';
import { createSunmiSavedPrinter } from '@/lib/printer-types';
import type { DeviceInfo } from 'react-native-esc-pos-printer';
import {
    DEFAULT_SIMULATOR_PRINTER_NAME,
    DEFAULT_MANUAL_PRINTER_PORT,
    createSimulatorSavedPrinter,
    createManualSavedPrinter,
    buildTcpPrinterTarget,
    escposOpenCashDrawer,
    formatPrinterError,
    getPrinterDriver,
    isSimulatorPrinter,
    isSamePhysicalPrinter,
    isValidIpv4Address,
    isValidPrinterPort,
    mergeSavedPrinter,
    type SavedPrinter,
} from '@/lib/escpos-printer';
import { getDefaultPrinterAssignment, hasAnySimulatorAssignment, isDefaultPrinterAssignment } from '@/lib/printer-routing';
import { SettingsActionTile } from '@/components/settings/SettingsActionTile';
import { SettingsSectionCard } from '@/components/settings/SettingsSectionCard';
import { useAppSettingsQuery } from '@/hooks/useAppSettingsQuery';
import { useAppSettingsStore } from '@/stores/appSettingsStore';
import { usePrinterAutomationStore } from '@/stores/printerAutomationStore';
import { posCatalog } from '@/providers/PosCatalogProvider';
import { JOURNAL_LOGS_ENABLED } from '@/lib/journal-config';
import { DEFAULT_STORE_INFO, fetchStoreInfo, saveStoreInfo, type StoreInfo } from '@/lib/store-info';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import type { StoreHours } from '@my-small-business/types';
import {
    STORE_HOURS_DAYS,
    buildDefaultStoreHours,
    fetchStoreHoursSettings,
    formatStoreHoursTime,
    getCustomStoreHoursOverrides,
    getStoreDateContext,
    isDateOverrideKey,
    isValidDateString,
    isValidTimeString,
    saveStoreHoursSettings,
    summarizeTodayStoreHours,
} from '@/lib/store-hours';
import { invalidateLocalMarketplaceSession } from '@/lib/marketplace-local-session';
import { pickSettingsBackup, writeSavedSettingsBackupFile } from '@/lib/settings-backup-device';

/** Settings choices use an outlined teal selection rather than Paper's tonal grey. */
function SettingsChoice({ selected, style, contentStyle, labelStyle, ...props }: Omit<ComponentProps<typeof Button>, 'mode'> & { selected: boolean }) {
    return <Button {...props} mode="outlined" accessibilityState={{ ...props.accessibilityState, selected }} hitSlop={2} buttonColor={selected ? t.color.primaryTint : t.color.surface} textColor={selected ? t.color.primary : t.color.text} style={[{ height: 44, borderColor: selected ? '#80B9B5' : t.color.border }, style]} contentStyle={[contentStyle, { height: 44, minHeight: 44 }]} labelStyle={[{ fontSize: 14, marginHorizontal: 15, marginVertical: 9 }, labelStyle]} />;
}

type SettingsDialogKey = 'refresh' | 'sound' | 'uberSound' | 'doorDashSound' | 'printer' | 'savedPrinters' | 'liveOrders' | 'marketplace' | 'printDiagnostics' | 'journal' | 'storeInfo' | 'storeHours' | 'callerId' | 'routing' | 'receipts' | 'cashDrawer' | null;

const SETTINGS_MODAL_TITLES: Record<Exclude<SettingsDialogKey, null>, string> = {
    refresh: 'Refresh interval',
    sound: 'Order sound',
    uberSound: 'Uber Eats alarm',
    doorDashSound: 'DoorDash alarm',
    printer: 'Kitchen printer',
    savedPrinters: 'Kitchen printer',
    routing: 'Printer section routing',
    receipts: 'Receipt & print behaviour',
    cashDrawer: 'Cash drawer',
    liveOrders: 'Live order cards',
    marketplace: 'Marketplace auto-sync',
    printDiagnostics: 'Print diagnostics',
    journal: 'Print journal',
    storeInfo: 'Store information',
    storeHours: 'Store opening hours',
    callerId: 'Caller ID',
};

export default function SettingsScreen() {
    const { width: windowWidth } = useWindowDimensions();
    const compact = windowWidth < 600;
    const [syncPresetsExpanded, setSyncPresetsExpanded] = useState(false);
    const router = useRouter();
    const { data: currentSettings = DEFAULT_APP_SETTINGS } = useAppSettingsQuery();
    const saveSettings = useAppSettingsStore((state) => state.saveSettings);
    const journalEntries = usePrinterAutomationStore((state) => state.journalEntries);
    const clearJournal = usePrinterAutomationStore((state) => state.clearJournal);
    const [selection, setSelection] = useState<SheetSelection | null>(null);
    const [callerDiagnosticsExpanded, setCallerDiagnosticsExpanded] = useState(false);
    const [activeDialog, setActiveDialog] = useState<SettingsDialogKey>(null);
    const [refreshIntervalSecText, setRefreshIntervalSecText] = useState(String(DEFAULT_APP_SETTINGS.refreshIntervalSec));
    const [soundEnabled, setSoundEnabled] = useState<boolean>(DEFAULT_APP_SETTINGS.soundEnabled);
    const [soundId, setSoundId] = useState<SoundId>(DEFAULT_APP_SETTINGS.soundId);
    const [repeatCountText, setRepeatCountText] = useState(String(DEFAULT_APP_SETTINGS.soundRepeatCount));
    const [marketplaceUberSoundEnabled, setMarketplaceUberSoundEnabled] = useState(DEFAULT_APP_SETTINGS.marketplaceUberSoundEnabled);
    const [marketplaceUberSoundId, setMarketplaceUberSoundId] = useState<SoundId>(DEFAULT_APP_SETTINGS.marketplaceUberSoundId);
    const [uberRepeatCountText, setUberRepeatCountText] = useState(String(DEFAULT_APP_SETTINGS.marketplaceUberSoundRepeatCount));
    const [marketplaceDoorDashSoundEnabled, setMarketplaceDoorDashSoundEnabled] = useState(DEFAULT_APP_SETTINGS.marketplaceDoorDashSoundEnabled);
    const [marketplaceDoorDashSoundId, setMarketplaceDoorDashSoundId] = useState<SoundId>(DEFAULT_APP_SETTINGS.marketplaceDoorDashSoundId);
    const [doorDashRepeatCountText, setDoorDashRepeatCountText] = useState(String(DEFAULT_APP_SETTINGS.marketplaceDoorDashSoundRepeatCount));
    const [liveOrderCardLayout, setLiveOrderCardLayout] = useState<'horizontal' | 'vertical'>(DEFAULT_APP_SETTINGS.liveOrderCardLayout);
    const [liveOrderCardsPerScreen, setLiveOrderCardsPerScreen] = useState<3 | 4>(DEFAULT_APP_SETTINGS.liveOrderCardsPerScreen);
    const [liveOrderCardPreviewItems, setLiveOrderCardPreviewItems] = useState(DEFAULT_APP_SETTINGS.liveOrderCardPreviewItems);
    const [marketplaceAutoSyncEnabled, setMarketplaceAutoSyncEnabled] = useState(DEFAULT_APP_SETTINGS.marketplaceAutoSyncEnabled);
    const [marketplaceSyncIntervalSecText, setMarketplaceSyncIntervalSecText] = useState(String(DEFAULT_APP_SETTINGS.marketplaceSyncIntervalSec));
    const [marketplaceDoorDashSyncEnabled, setMarketplaceDoorDashSyncEnabled] = useState(DEFAULT_APP_SETTINGS.marketplaceDoorDashSyncEnabled);
    const [marketplaceDoorDashSyncIntervalSecText, setMarketplaceDoorDashSyncIntervalSecText] = useState(String(DEFAULT_APP_SETTINGS.marketplaceDoorDashSyncIntervalSec));
    const [marketplaceUberSyncEnabled, setMarketplaceUberSyncEnabled] = useState(DEFAULT_APP_SETTINGS.marketplaceUberSyncEnabled);
    const [marketplaceUberSyncIntervalSecText, setMarketplaceUberSyncIntervalSecText] = useState(String(DEFAULT_APP_SETTINGS.marketplaceUberSyncIntervalSec));
    const [marketplaceSyncStartTime, setMarketplaceSyncStartTime] = useState(DEFAULT_APP_SETTINGS.marketplaceSyncStartTime);
    const [marketplaceSyncEndTime, setMarketplaceSyncEndTime] = useState(DEFAULT_APP_SETTINGS.marketplaceSyncEndTime);
    const [marketplaceDoorDashFetchMode, setMarketplaceDoorDashFetchMode] = useState<MarketplaceFetchMode>(DEFAULT_APP_SETTINGS.marketplaceDoorDashFetchMode);
    const [marketplaceDoorDashCustomServerUrl, setMarketplaceDoorDashCustomServerUrl] = useState(DEFAULT_APP_SETTINGS.marketplaceDoorDashCustomServerUrl);
    const [marketplaceUberFetchMode, setMarketplaceUberFetchMode] = useState<MarketplaceFetchMode>(DEFAULT_APP_SETTINGS.marketplaceUberFetchMode);
    const [marketplaceUberCustomServerUrl, setMarketplaceUberCustomServerUrl] = useState(DEFAULT_APP_SETTINGS.marketplaceUberCustomServerUrl);
    const [callerIdEnabled, setCallerIdEnabled] = useState(DEFAULT_APP_SETTINGS.callerIdEnabled);
    const [aiCallAssistantEnabled, setAiCallAssistantEnabled] = useState(DEFAULT_APP_SETTINGS.aiCallAssistantEnabled);
    const [callerIdPortText, setCallerIdPortText] = useState(String(DEFAULT_APP_SETTINGS.callerIdPort));
    const [callerIdDisplaySecondsText, setCallerIdDisplaySecondsText] = useState(String(DEFAULT_APP_SETTINGS.callerIdDisplaySeconds));
    const [callerIdSipResponsesText, setCallerIdSipResponsesText] = useState(DEFAULT_APP_SETTINGS.callerIdSipResponses.join(', '));
    const [registerName, setRegisterName] = useState(DEFAULT_APP_SETTINGS.registerName);
    const [printerDebugFooter, setPrinterDebugFooter] = useState(DEFAULT_APP_SETTINGS.printerDebugFooter);

    const [printerEnabled, setPrinterEnabled] = useState<boolean>(DEFAULT_APP_SETTINGS.printerEnabled);
    const [printerAutoPrint, setPrinterAutoPrint] = useState<boolean>(DEFAULT_APP_SETTINGS.printerAutoPrint);
    const [instoreOrderAutoPrintEnabled, setInstoreOrderAutoPrintEnabled] = useState(DEFAULT_APP_SETTINGS.instoreOrderAutoPrintEnabled);
    const [instoreCustomerReceiptAutoPrintEnabled, setInstoreCustomerReceiptAutoPrintEnabled] = useState(DEFAULT_APP_SETTINGS.instoreCustomerReceiptAutoPrintEnabled);
    const [instoreCustomerReceiptPrinterTarget, setInstoreCustomerReceiptPrinterTarget] = useState<string | null>(DEFAULT_APP_SETTINGS.instoreCustomerReceiptPrinterTarget);
    const [instoreCustomerReceiptEnabledFromTime, setInstoreCustomerReceiptEnabledFromTime] = useState(DEFAULT_APP_SETTINGS.instoreCustomerReceiptEnabledFromTime || '');
    const [instoreCustomerReceiptEnabledToTime, setInstoreCustomerReceiptEnabledToTime] = useState(DEFAULT_APP_SETTINGS.instoreCustomerReceiptEnabledToTime || '');
    const [instoreInstantTicketEnabledFromTime, setInstoreInstantTicketEnabledFromTime] = useState(DEFAULT_APP_SETTINGS.instoreInstantTicketEnabledFromTime || '');
    const [instoreInstantTicketEnabledToTime, setInstoreInstantTicketEnabledToTime] = useState(DEFAULT_APP_SETTINGS.instoreInstantTicketEnabledToTime || '');
    const [instoreInstantTicketEnabled, setInstoreInstantTicketEnabled] = useState(DEFAULT_APP_SETTINGS.instoreInstantTicketEnabled);
    const [instoreInstantTicketPrinterTarget, setInstoreInstantTicketPrinterTarget] = useState<string | null>(DEFAULT_APP_SETTINGS.instoreInstantTicketPrinterTarget);
    const [cashDrawerEnabled, setCashDrawerEnabled] = useState<boolean>(DEFAULT_APP_SETTINGS.cashDrawerEnabled);
    const [cashDrawerAutoOpenOnCash, setCashDrawerAutoOpenOnCash] = useState<boolean>(DEFAULT_APP_SETTINGS.cashDrawerAutoOpenOnCash);
    const [cashDrawerPrinterTarget, setCashDrawerPrinterTarget] = useState<string | null>(DEFAULT_APP_SETTINGS.cashDrawerPrinterTarget);
    const [cashDrawerPin, setCashDrawerPin] = useState<CashDrawerPin>(DEFAULT_APP_SETTINGS.cashDrawerPin);
    const [testingCashDrawer, setTestingCashDrawer] = useState(false);
    const [printerSaved, setPrinterSaved] = useState<SavedPrinter[]>(DEFAULT_APP_SETTINGS.printerSaved);
    const [printerSelectedTarget, setPrinterSelectedTarget] = useState<string | null>(DEFAULT_APP_SETTINGS.printerSelectedTarget);
    const [printerSectionAssignments, setPrinterSectionAssignments] = useState<PrinterSectionAssignment[]>(
        DEFAULT_APP_SETTINGS.printerSectionAssignments
    );
    const [printerDelayPrintSecText, setPrinterDelayPrintSecText] = useState(
        String(DEFAULT_APP_SETTINGS.printerDelayPrintSec)
    );
    const [printerClaimDelaySecText, setPrinterClaimDelaySecText] = useState(
        String(DEFAULT_APP_SETTINGS.printerClaimDelaySec)
    );
    const [printerPaperWidth, setPrinterPaperWidth] = useState<'58mm' | '80mm'>(DEFAULT_APP_SETTINGS.printerPaperWidth);
    const [printerReceiptMode, setPrinterReceiptMode] = useState(DEFAULT_APP_SETTINGS.printerReceiptMode);
    const [printerHighQuality, setPrinterHighQuality] = useState<boolean>(DEFAULT_APP_SETTINGS.printerHighQuality);
    const [manualPrinterIp, setManualPrinterIp] = useState('');
    const [manualPrinterPortText, setManualPrinterPortText] = useState(String(DEFAULT_MANUAL_PRINTER_PORT));
    const [manualPrinterName, setManualPrinterName] = useState('');
    const [manualPrinterDriver, setManualPrinterDriver] = useState<'rawTcp' | 'simulator' | 'sunmi'>('rawTcp');
    const [editingManualPrinterTarget, setEditingManualPrinterTarget] = useState<string | null>(null);

    const [saving, setSaving] = useState(false);
    const [settingsBackupBusy, setSettingsBackupBusy] = useState(false);
    const [storeInfo, setStoreInfo] = useState<StoreInfo>(DEFAULT_STORE_INFO);
    const [storeHours, setStoreHours] = useState<StoreHours>(() => buildDefaultStoreHours('10:00', '21:00'));
    const [showOpeningHours, setShowOpeningHours] = useState(true);
    const [customHourDate, setCustomHourDate] = useState(() => getStoreDateContext().dateStr);
    const [customHourClosed, setCustomHourClosed] = useState(true);
    const [customHourOpen, setCustomHourOpen] = useState('10:00');
    const [customHourClose, setCustomHourClose] = useState('21:00');
    const [showCustomDatePicker, setShowCustomDatePicker] = useState(false);

    const { printers, isDiscovering, printerError, start, stop, pairBluetoothDevice } = usePrintersDiscovery();

    useEffect(() => {
        void fetchStoreInfo().then(setStoreInfo).catch(() => undefined);
        void fetchStoreHoursSettings()
            .then(({ storeHours: loadedHours, showOpeningHours: loadedShow }) => {
                setStoreHours(loadedHours);
                setShowOpeningHours(loadedShow);
            })
            .catch(() => undefined);
        setRefreshIntervalSecText(String(currentSettings.refreshIntervalSec));
        setSoundEnabled(currentSettings.soundEnabled);
        setSoundId(currentSettings.soundId);
        setRepeatCountText(String(currentSettings.soundRepeatCount));
        setMarketplaceUberSoundEnabled(currentSettings.marketplaceUberSoundEnabled);
        setMarketplaceUberSoundId(currentSettings.marketplaceUberSoundId);
        setUberRepeatCountText(String(currentSettings.marketplaceUberSoundRepeatCount));
        setMarketplaceDoorDashSoundEnabled(currentSettings.marketplaceDoorDashSoundEnabled);
        setMarketplaceDoorDashSoundId(currentSettings.marketplaceDoorDashSoundId);
        setDoorDashRepeatCountText(String(currentSettings.marketplaceDoorDashSoundRepeatCount));
        setLiveOrderCardLayout(currentSettings.liveOrderCardLayout);
        setLiveOrderCardsPerScreen(currentSettings.liveOrderCardsPerScreen);
        setLiveOrderCardPreviewItems(currentSettings.liveOrderCardPreviewItems);
        setMarketplaceAutoSyncEnabled(currentSettings.marketplaceAutoSyncEnabled);
        setMarketplaceSyncIntervalSecText(String(currentSettings.marketplaceSyncIntervalSec));
        setMarketplaceDoorDashSyncEnabled(currentSettings.marketplaceDoorDashSyncEnabled);
        setMarketplaceDoorDashSyncIntervalSecText(String(currentSettings.marketplaceDoorDashSyncIntervalSec));
        setMarketplaceUberSyncEnabled(currentSettings.marketplaceUberSyncEnabled);
        setMarketplaceUberSyncIntervalSecText(String(currentSettings.marketplaceUberSyncIntervalSec));
        setMarketplaceSyncStartTime(currentSettings.marketplaceSyncStartTime);
        setMarketplaceSyncEndTime(currentSettings.marketplaceSyncEndTime);
        setMarketplaceDoorDashFetchMode(currentSettings.marketplaceDoorDashFetchMode);
        setMarketplaceDoorDashCustomServerUrl(currentSettings.marketplaceDoorDashCustomServerUrl);
        setMarketplaceUberFetchMode(currentSettings.marketplaceUberFetchMode);
        setMarketplaceUberCustomServerUrl(currentSettings.marketplaceUberCustomServerUrl);
        setCallerIdEnabled(currentSettings.callerIdEnabled);
        setAiCallAssistantEnabled(currentSettings.aiCallAssistantEnabled);
        setCallerIdPortText(String(currentSettings.callerIdPort));
        setCallerIdDisplaySecondsText(String(currentSettings.callerIdDisplaySeconds));
        setCallerIdSipResponsesText(currentSettings.callerIdSipResponses.join(', '));
        setRegisterName(currentSettings.registerName);
        setPrinterDebugFooter(currentSettings.printerDebugFooter);

        setPrinterEnabled(currentSettings.printerEnabled);
        setPrinterAutoPrint(currentSettings.printerAutoPrint);
        setInstoreOrderAutoPrintEnabled(currentSettings.instoreOrderAutoPrintEnabled);
        setInstoreCustomerReceiptAutoPrintEnabled(currentSettings.instoreCustomerReceiptAutoPrintEnabled);
        setInstoreCustomerReceiptPrinterTarget(currentSettings.instoreCustomerReceiptPrinterTarget);
        setInstoreCustomerReceiptEnabledFromTime(currentSettings.instoreCustomerReceiptEnabledFromTime || '');
        setInstoreCustomerReceiptEnabledToTime(currentSettings.instoreCustomerReceiptEnabledToTime || '');
        setInstoreInstantTicketEnabledFromTime(currentSettings.instoreInstantTicketEnabledFromTime || '');
        setInstoreInstantTicketEnabledToTime(currentSettings.instoreInstantTicketEnabledToTime || '');
        setInstoreInstantTicketEnabled(currentSettings.instoreInstantTicketEnabled);
        setInstoreInstantTicketPrinterTarget(currentSettings.instoreInstantTicketPrinterTarget);
        setCashDrawerEnabled(currentSettings.cashDrawerEnabled);
        setCashDrawerAutoOpenOnCash(currentSettings.cashDrawerAutoOpenOnCash);
        setCashDrawerPrinterTarget(currentSettings.cashDrawerPrinterTarget);
        setCashDrawerPin(currentSettings.cashDrawerPin);
        setPrinterSaved(currentSettings.printerSaved);
        setPrinterSelectedTarget(currentSettings.printerSelectedTarget);
        setPrinterSectionAssignments(currentSettings.printerSectionAssignments);
        setPrinterDelayPrintSecText(String(currentSettings.printerDelayPrintSec));
        setPrinterClaimDelaySecText(String(currentSettings.printerClaimDelaySec));
        setPrinterPaperWidth(currentSettings.printerPaperWidth);
        setPrinterReceiptMode(currentSettings.printerReceiptMode);
        setPrinterHighQuality(currentSettings.printerHighQuality);
    }, [currentSettings]);

    const printerPage = activeDialog !== null && ['printer', 'savedPrinters', 'routing', 'receipts', 'cashDrawer', 'journal'].includes(activeDialog);
    const editorOpen = activeDialog !== null;
    const restoreEditorDraft = useRef<(() => void) | null>(null);
    useEffect(() => {
        if (!editorOpen) { restoreEditorDraft.current = null; return; }
        // Capture the hub draft at entry; Cancel preserves earlier completed edits.
        restoreEditorDraft.current = () => {
            setRefreshIntervalSecText(refreshIntervalSecText);
            setSoundEnabled(soundEnabled);
            setSoundId(soundId);
            setRepeatCountText(repeatCountText);
            setMarketplaceUberSoundEnabled(marketplaceUberSoundEnabled);
            setMarketplaceUberSoundId(marketplaceUberSoundId);
            setUberRepeatCountText(uberRepeatCountText);
            setMarketplaceDoorDashSoundEnabled(marketplaceDoorDashSoundEnabled);
            setMarketplaceDoorDashSoundId(marketplaceDoorDashSoundId);
            setDoorDashRepeatCountText(doorDashRepeatCountText);
            setLiveOrderCardLayout(liveOrderCardLayout);
            setLiveOrderCardsPerScreen(liveOrderCardsPerScreen);
            setLiveOrderCardPreviewItems(liveOrderCardPreviewItems);
            setMarketplaceAutoSyncEnabled(marketplaceAutoSyncEnabled);
            setMarketplaceSyncIntervalSecText(marketplaceSyncIntervalSecText);
            setMarketplaceDoorDashSyncEnabled(marketplaceDoorDashSyncEnabled);
            setMarketplaceDoorDashSyncIntervalSecText(marketplaceDoorDashSyncIntervalSecText);
            setMarketplaceUberSyncEnabled(marketplaceUberSyncEnabled);
            setMarketplaceUberSyncIntervalSecText(marketplaceUberSyncIntervalSecText);
            setMarketplaceSyncStartTime(marketplaceSyncStartTime);
            setMarketplaceSyncEndTime(marketplaceSyncEndTime);
            setMarketplaceDoorDashFetchMode(marketplaceDoorDashFetchMode);
            setMarketplaceDoorDashCustomServerUrl(marketplaceDoorDashCustomServerUrl);
            setMarketplaceUberFetchMode(marketplaceUberFetchMode);
            setMarketplaceUberCustomServerUrl(marketplaceUberCustomServerUrl);
            setCallerIdEnabled(callerIdEnabled);
            setAiCallAssistantEnabled(aiCallAssistantEnabled);
            setCallerIdPortText(callerIdPortText);
            setCallerIdDisplaySecondsText(callerIdDisplaySecondsText);
            setCallerIdSipResponsesText(callerIdSipResponsesText);
            setRegisterName(registerName);
            setPrinterDebugFooter(printerDebugFooter);
            setPrinterEnabled(printerEnabled);
            setPrinterAutoPrint(printerAutoPrint);
            setInstoreOrderAutoPrintEnabled(instoreOrderAutoPrintEnabled);
            setInstoreCustomerReceiptAutoPrintEnabled(instoreCustomerReceiptAutoPrintEnabled);
            setInstoreCustomerReceiptPrinterTarget(instoreCustomerReceiptPrinterTarget);
            setInstoreCustomerReceiptEnabledFromTime(instoreCustomerReceiptEnabledFromTime);
            setInstoreCustomerReceiptEnabledToTime(instoreCustomerReceiptEnabledToTime);
            setInstoreInstantTicketEnabledFromTime(instoreInstantTicketEnabledFromTime);
            setInstoreInstantTicketEnabledToTime(instoreInstantTicketEnabledToTime);
            setInstoreInstantTicketEnabled(instoreInstantTicketEnabled);
            setInstoreInstantTicketPrinterTarget(instoreInstantTicketPrinterTarget);
            setCashDrawerEnabled(cashDrawerEnabled);
            setCashDrawerAutoOpenOnCash(cashDrawerAutoOpenOnCash);
            setCashDrawerPrinterTarget(cashDrawerPrinterTarget);
            setCashDrawerPin(cashDrawerPin);
            setPrinterSaved(printerSaved);
            setPrinterSelectedTarget(printerSelectedTarget);
            setPrinterSectionAssignments(printerSectionAssignments);
            setPrinterDelayPrintSecText(printerDelayPrintSecText);
            setPrinterClaimDelaySecText(printerClaimDelaySecText);
            setPrinterPaperWidth(printerPaperWidth);
            setPrinterReceiptMode(printerReceiptMode);
            setPrinterHighQuality(printerHighQuality);
            setStoreInfo(storeInfo);
            setStoreHours(storeHours);
            setShowOpeningHours(showOpeningHours);
        };
    }, [editorOpen]);
    const cancelEditor = () => {
        setSelection(null);
        restoreEditorDraft.current?.();
        setActiveDialog(null);
    };

    const selectedSoundLabel = useMemo(
        () => SOUND_OPTIONS.find((o) => o.id === soundId)?.label ?? soundId,
        [soundId]
    );

    const defaultPrinterAssignment = useMemo(
        () => getDefaultPrinterAssignment({ printerSectionAssignments, printerSelectedTarget }),
        [printerSectionAssignments, printerSelectedTarget]
    );
    const defaultPrinterAssignmentId = defaultPrinterAssignment?.id || 'default-printer';

    const selectedPrinter = useMemo(
        () => printerSaved.find((printer) => printer.target === (defaultPrinterAssignment?.printerTarget || printerSelectedTarget)) || null,
        [defaultPrinterAssignment?.printerTarget, printerSaved, printerSelectedTarget]
    );

    const discoveredPrinterMatches = useMemo(
        () =>
            printers.map((printer) => {
                const exactSaved = printerSaved.find((saved) => saved.target === printer.target) || null;
                const matchedSaved =
                    exactSaved || printerSaved.find((saved) => isSamePhysicalPrinter(saved, printer)) || null;
                return {
                    printer,
                    exactSaved,
                    matchedSaved,
                    isSelected: printer.target === printerSelectedTarget || matchedSaved?.target === printerSelectedTarget,
                    needsReplacement: !!matchedSaved && matchedSaved.target !== printer.target,
                };
            }),
        [printerSaved, printerSelectedTarget, printers]
    );

    const marketplaceSummary = (() => {
        const modeTag = (mode: MarketplaceFetchMode) =>
            mode === 'local' ? 'Local' : mode === 'custom' ? 'Custom' : 'Server';
        const parts: string[] = [];
        if (marketplaceDoorDashSyncEnabled) {
            parts.push(`DoorDash (${marketplaceDoorDashSyncIntervalSecText || 30}s • ${modeTag(marketplaceDoorDashFetchMode)})`);
        }
        if (marketplaceUberSyncEnabled) {
            parts.push(`Uber Eats (${marketplaceUberSyncIntervalSecText || 30}s • ${modeTag(marketplaceUberFetchMode)})`);
        }
        if (parts.length > 0) return parts.join(', ');
        return `Auto-sync off • DD ${modeTag(marketplaceDoorDashFetchMode)}, UE ${modeTag(marketplaceUberFetchMode)}`;
    })();
    const refreshSummary = `Every ${refreshIntervalSecText} seconds`;
    const soundSummary = soundEnabled ? `${selectedSoundLabel} • ${repeatCountText} plays` : 'Disabled';
    const marketplaceSoundControls = {
        uberSound: { label: 'Uber Eats', enabled: marketplaceUberSoundEnabled, setEnabled: setMarketplaceUberSoundEnabled, soundId: marketplaceUberSoundId, setSoundId: setMarketplaceUberSoundId, repeats: uberRepeatCountText, setRepeats: setUberRepeatCountText },
        doorDashSound: { label: 'DoorDash', enabled: marketplaceDoorDashSoundEnabled, setEnabled: setMarketplaceDoorDashSoundEnabled, soundId: marketplaceDoorDashSoundId, setSoundId: setMarketplaceDoorDashSoundId, repeats: doorDashRepeatCountText, setRepeats: setDoorDashRepeatCountText },
    };
    const marketplaceSoundEditor = activeDialog === 'uberSound' || activeDialog === 'doorDashSound' ? marketplaceSoundControls[activeDialog] : null;
    const liveOrdersSummary = liveOrderCardLayout === 'vertical'
        ? `Vertical (${liveOrderCardsPerScreen} cards)`
        : 'Horizontal';
    const callerIdSummary = callerIdEnabled ? `Port ${callerIdPortText}` : 'Disabled';
    const printerSummary = !printerEnabled
        ? printerSectionAssignments.some((assignment) => {
            const printer = printerSaved.find((item) => item.target === assignment.printerTarget) || null;
            return isSimulatorPrinter(printer);
        })
            ? 'Simulator'
            : 'Disabled'
        : `${selectedPrinter?.deviceName ?? 'No default printer selected'} • ${Math.max(printerSectionAssignments.length - 1, 0)} section rule${printerSectionAssignments.length === 2 ? '' : 's'}`;
    const hasSimulatorRouting = hasAnySimulatorAssignment({ printerSectionAssignments });
    const hasPrinterCapability = printerEnabled || hasSimulatorRouting;
    const savedPhysicalPrinters = useMemo(
        () => printerSaved.filter((printer) => !isSimulatorPrinter(printer)),
        [printerSaved]
    );
    const hasInstantTicketPrinterCapability = printerEnabled && savedPhysicalPrinters.length > 0;
    const selectedCashDrawerPrinter = useMemo(
        () => savedPhysicalPrinters.find((printer) => printer.target === cashDrawerPrinterTarget) || null,
        [savedPhysicalPrinters, cashDrawerPrinterTarget]
    );
    const cashDrawerSummary = !cashDrawerEnabled
        ? 'Disabled'
        : `${selectedCashDrawerPrinter?.deviceName ?? 'No device selected'}${cashDrawerAutoOpenOnCash ? ' • Auto on Cash' : ' • Manual only'}`;
    const recentJournalLabel = journalEntries.length === 0
        ? 'No logs yet'
        : `${journalEntries.length} recent entr${journalEntries.length === 1 ? 'y' : 'ies'}`;
    const logLevelBadgeStyles = {
        info: styles.logLevelBadgeinfo,
        decision: styles.logLevelBadgedecision,
        success: styles.logLevelBadgesuccess,
        error: styles.logLevelBadgeerror,
    };

    const openSoundPicker = () => setSelection({ title: 'Choose notification sound', value: soundId, options: SOUND_OPTIONS.map((option) => ({ value: option.id, label: option.label })), onSelect: (value) => setSoundId(value as SoundId) });

    const parseIntOr = (value: string, fallback: number) => {
        const n = Number.parseInt(value, 10);
        return Number.isFinite(n) ? n : fallback;
    };

    const handleStartDiscovery = async () => {
        try {
            if (isDiscovering) {
                stop();
                await new Promise((resolve) => setTimeout(resolve, 300));
            } else {
                try {
                    stop();
                } catch {
                    // Some native implementations throw when stop is called while idle.
                }
                await new Promise((resolve) => setTimeout(resolve, 300));
            }
            await start({ timeout: 8000, autoStop: true });
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (message.toLowerCase().includes('try to start search when search had been done')) {
                return;
            }
            Alert.alert('Printer discovery error', message || 'Failed to start printer discovery.');
        }
    };

    const handlePreview = async () => {
        const repeatCount = parseIntOr(repeatCountText, DEFAULT_APP_SETTINGS.soundRepeatCount);
        await playNewOrderSound({ soundId, repeatCount, delayMs: 2000 });
    };

    const handleClearJournal = () => {
        Alert.alert(
            'Clear journal?',
            'This removes all saved journal entries on this device.',
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Clear journal',
                    style: 'destructive',
                    onPress: () => clearJournal(),
                },
            ]
        );
    };

    const handleClearPosCache = () => {
        Alert.alert(
            'Refresh POS catalogue?',
            'Reload categories, products, customizations, promotions, and layouts now. Your current menu remains available while refreshing.',
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Refresh catalogue',
                    onPress: async () => {
                        await posCatalog.refresh('manual');
                        const error = posCatalog.getState().error;
                        Alert.alert(error ? 'Catalogue refresh failed' : 'Catalogue refreshed', error ?? 'The POS menu is up to date.');
                    },
                },
            ]
        );
    };

    useEffect(() => {
        if (printerError && (printerError as any)?.message) {
            const message = String((printerError as any).message);
            if (message.toLowerCase().includes('try to start search when search had been done')) {
                return;
            }
            Alert.alert('Printer discovery error', message);
        }
    }, [printerError]);

    const toSavedPrinter = (p: DeviceInfo): SavedPrinter => ({
        target: p.target,
        deviceName: p.deviceName,
        driver: 'epsonSdk',
        ipAddress: p.ipAddress,
        macAddress: p.macAddress,
        bdAddress: p.bdAddress,
        deviceType: p.deviceType,
    });

    const addDiscoveredPrinter = async (p: DeviceInfo, options?: { replaceExisting?: boolean }) => {
        const hasBluetoothIdentity = !!p.bdAddress;
        if (hasBluetoothIdentity && p.macAddress) {
            try {
                await pairBluetoothDevice(p.macAddress);
            } catch {
                // Pairing may be unsupported or already completed.
            }
        }

        const saved = toSavedPrinter(p);

        setPrinterSaved((prev) => {
            const exactIndex = prev.findIndex((existing) => existing.target === saved.target);
            if (exactIndex >= 0) {
                const next = [...prev];
                next[exactIndex] = mergeSavedPrinter(next[exactIndex], saved);
                return next;
            }

            const matchedIndex = prev.findIndex((existing) => isSamePhysicalPrinter(existing, saved));
            if (matchedIndex >= 0 && options?.replaceExisting === true) {
                const next = [...prev];
                next[matchedIndex] = mergeSavedPrinter(prev[matchedIndex], saved);
                return next;
            }

            return [saved, ...prev];
        });

        setPrinterSelectedTarget(saved.target);
        setPrinterSectionAssignments((prev) => {
            const hasDefault = prev.some((assignment) => isDefaultPrinterAssignment(assignment));
            if (!hasDefault) {
                return [{
                    id: 'default-printer',
                    sectionName: 'Default',
                    printerTarget: saved.target,
                    isDefault: true,
                }, ...prev];
            }

            return prev.map((assignment) => (
                isDefaultPrinterAssignment(assignment)
                    ? { ...assignment, printerTarget: saved.target, isDefault: true, sectionName: 'Default' }
                    : assignment
            ));
        });
        setPrinterEnabled(true);
        Alert.alert('Printer added', `${saved.deviceName} was added to saved printers.`);
    };

    const removeSavedPrinter = (target: string) => {
        setPrinterSaved((prev) => prev.filter((printer) => printer.target !== target));
        setPrinterSelectedTarget((current) => (current === target ? null : current));
        setInstoreInstantTicketPrinterTarget((current) => (current === target ? null : current));
        setCashDrawerPrinterTarget((current) => (current === target ? null : current));
        setPrinterSectionAssignments((prev) => prev.map((assignment) => (
            assignment.printerTarget === target
                ? { ...assignment, printerTarget: null }
                : assignment
        )));
        if (editingManualPrinterTarget === target) {
            setEditingManualPrinterTarget(null);
            setManualPrinterIp('');
            setManualPrinterPortText(String(DEFAULT_MANUAL_PRINTER_PORT));
            setManualPrinterName('');
            setManualPrinterDriver('rawTcp');
        }
    };

    const resetManualPrinterForm = () => {
        setEditingManualPrinterTarget(null);
        setManualPrinterIp('');
        setManualPrinterPortText(String(DEFAULT_MANUAL_PRINTER_PORT));
        setManualPrinterName('');
        setManualPrinterDriver('rawTcp');
    };

    const startEditingManualPrinter = (printer: SavedPrinter) => {
        setEditingManualPrinterTarget(printer.target);
        setManualPrinterDriver(getPrinterDriver(printer) === 'sunmi' ? 'sunmi' : getPrinterDriver(printer) === 'simulator' ? 'simulator' : 'rawTcp');
        setManualPrinterIp(printer.ipAddress?.trim() || '');
        setManualPrinterPortText(String(printer.port ?? DEFAULT_MANUAL_PRINTER_PORT));
        setManualPrinterName(printer.deviceName || '');
    };

    const handleManualPrinterAdd = () => {
        const deviceName = manualPrinterName.trim();
        if (manualPrinterDriver === 'sunmi') {
            if (Platform.OS !== 'android') { Alert.alert('Unsupported device', 'Sunmi built-in printing requires Android.'); return; }
            const printer = createSunmiSavedPrinter(deviceName);
            setPrinterSaved((prev) => [printer, ...prev.filter((p) => p.target !== printer.target)]);
            setPrinterSelectedTarget(printer.target);
            updatePrinterAssignmentTarget(defaultPrinterAssignmentId, printer.target);
            setPrinterEnabled(true);
            resetManualPrinterForm();
            return;
        }
        if (manualPrinterDriver === 'simulator') {
            const simulatorPrinter = createSimulatorSavedPrinter(deviceName || DEFAULT_SIMULATOR_PRINTER_NAME);
            const existing = printerSaved.find((printer) => printer.target === simulatorPrinter.target) || null;

            if (existing) {
                Alert.alert('Printer already exists', `${simulatorPrinter.deviceName} is already saved.`);
                return;
            }

            setPrinterSaved((prev) => [simulatorPrinter, ...prev]);
            setPrinterSelectedTarget(simulatorPrinter.target);
            updatePrinterAssignmentTarget(defaultPrinterAssignmentId, simulatorPrinter.target);
            setPrinterEnabled(true);
            resetManualPrinterForm();
            Alert.alert('Printer added', `${simulatorPrinter.deviceName} was added as the default virtual printer.`);
            return;
        }

        const ipAddress = manualPrinterIp.trim();
        const port = parseIntOr(manualPrinterPortText, DEFAULT_MANUAL_PRINTER_PORT);

        if (!isValidIpv4Address(ipAddress)) {
            Alert.alert('Invalid IP address', 'Enter a valid IPv4 address like 192.168.1.50.');
            return;
        }
        if (!isValidPrinterPort(port)) {
            Alert.alert('Invalid port', 'Enter a printer port between 1 and 65535. Port 9100 is the usual default.');
            return;
        }

        const target = buildTcpPrinterTarget(ipAddress, port);
        const editingPrinter = editingManualPrinterTarget
            ? printerSaved.find((printer) => printer.target === editingManualPrinterTarget) || null
            : null;
        const existingByTarget = printerSaved.find((printer) => printer.target === target) || null;
        const existingByIp = printerSaved.find((printer) => (
            printer.ipAddress?.trim() === ipAddress && (printer.port ?? DEFAULT_MANUAL_PRINTER_PORT) === port
        )) || null;
        const existing = editingPrinter || existingByTarget || existingByIp;

        if (existing) {
            const updatedPrinter: SavedPrinter = {
                ...existing,
                ...createManualSavedPrinter(ipAddress, deviceName || existing.deviceName, port),
                deviceName: deviceName || existing.deviceName,
            };
            setPrinterSaved((prev) => prev.map((printer) => (
                printer.target === existing.target ? updatedPrinter : printer
            )));
            setPrinterSelectedTarget(updatedPrinter.target);
            setPrinterSectionAssignments((prev) => prev.map((assignment) => (
                assignment.printerTarget === existing.target
                    ? { ...assignment, printerTarget: updatedPrinter.target }
                    : assignment
            )));
            setInstoreInstantTicketPrinterTarget((current) => (
                current === existing.target ? updatedPrinter.target : current
            ));
            setPrinterEnabled(true);
            resetManualPrinterForm();
            Alert.alert('Printer updated', `${updatedPrinter.deviceName} is ready to use.`);
            return;
        }

        const manualPrinter = createManualSavedPrinter(ipAddress, deviceName, port);
        setPrinterSaved((prev) => [manualPrinter, ...prev]);
        setPrinterSelectedTarget(manualPrinter.target);
        updatePrinterAssignmentTarget(defaultPrinterAssignmentId, manualPrinter.target);
        setPrinterEnabled(true);
        resetManualPrinterForm();
        Alert.alert('Printer added', `${manualPrinter.deviceName} was added as the default printer.`);
    };

    useEffect(() => {
        if (printers.length === 0) return;

        setPrinterSaved((prev) => {
            let changed = false;
            const next = [...prev];

            for (const discovered of printers) {
                const savedPrinter = toSavedPrinter(discovered);
                const matchedIndex = next.findIndex((existing) => isSamePhysicalPrinter(existing, savedPrinter));
                if (matchedIndex >= 0 && next[matchedIndex].target !== savedPrinter.target) {
                    next[matchedIndex] = mergeSavedPrinter(next[matchedIndex], savedPrinter);
                    changed = true;
                }
            }

            return changed ? next : prev;
        });

        setPrinterSectionAssignments((prev) => {
            let changed = false;
            const next = prev.map((assignment) => {
                if (!assignment.printerTarget) return assignment;
                const currentSaved = printerSaved.find((printer) => printer.target === assignment.printerTarget) || null;
                if (!currentSaved) return assignment;
                const matched = printers.find((printer) => isSamePhysicalPrinter(currentSaved, printer));
                if (!matched || matched.target === assignment.printerTarget) return assignment;
                changed = true;
                return { ...assignment, printerTarget: matched.target };
            });
            return changed ? next : prev;
        });

        setPrinterSelectedTarget((current) => {
            if (!current) return current;
            const currentSaved = printerSaved.find((printer) => printer.target === current) || null;
            if (!currentSaved) return current;

            const matched = printers.find((printer) => isSamePhysicalPrinter(currentSaved, printer));
            if (!matched || matched.target === current) return current;
            return matched.target;
        });
    }, [printerSaved, printers]);

    const updatePrinterAssignmentTarget = (assignmentId: string, target: string | null) => {
        setPrinterSectionAssignments((prev) => prev.map((assignment) => (
            assignment.id === assignmentId ? { ...assignment, printerTarget: target } : assignment
        )));
    };

    const updatePrinterAssignmentPrintMode = (assignmentId: string, printMode: 'combine' | 'separate') => {
        setPrinterSectionAssignments((prev) => prev.map((assignment) => (
            assignment.id === assignmentId ? { ...assignment, printMode } : assignment
        )));
    };

    const updatePrinterAssignmentSection = (assignmentId: string, sectionName: string) => {
        setPrinterSectionAssignments((prev) => prev.map((assignment) => (
            assignment.id === assignmentId
                ? {
                    ...assignment,
                    sectionName: assignment.isDefault ? 'Default' : sectionName,
                }
                : assignment
        )));
    };

    const updatePrinterAssignmentTemplate = (assignmentId: string, template: 'kitchen' | 'customer-copy') => {
        setPrinterSectionAssignments((prev) => prev.map((assignment) => (
            assignment.id === assignmentId ? { ...assignment, template } : assignment
        )));
    };

    const updatePrinterAssignmentTimeWindow = (
        assignmentId: string,
        field: 'enabledFromTime' | 'enabledToTime',
        value: string
    ) => {
        setPrinterSectionAssignments((prev) => prev.map((assignment) => (
            assignment.id === assignmentId
                ? { ...assignment, [field]: value }
                : assignment
        )));
    };

    const addPrinterSectionAssignment = () => {
        setPrinterSectionAssignments((prev) => [
            ...prev,
            {
                id: `assignment-${Date.now()}`,
                sectionName: '',
                printerTarget: null,
                isDefault: false,
            },
        ]);
    };

    const removePrinterSectionAssignment = (assignmentId: string) => {
        setPrinterSectionAssignments((prev) => prev.filter((assignment) => assignment.id !== assignmentId));
    };

    const handleSave = async () => {
        const refreshIntervalSec = parseIntOr(refreshIntervalSecText, DEFAULT_APP_SETTINGS.refreshIntervalSec);
        const marketplaceDoorDashSyncIntervalSec = parseIntOr(
            marketplaceDoorDashSyncIntervalSecText,
            DEFAULT_APP_SETTINGS.marketplaceDoorDashSyncIntervalSec
        );
        const marketplaceUberSyncIntervalSec = parseIntOr(
            marketplaceUberSyncIntervalSecText,
            DEFAULT_APP_SETTINGS.marketplaceUberSyncIntervalSec
        );
        const resolvedMarketplaceAutoSyncEnabled = marketplaceDoorDashSyncEnabled || marketplaceUberSyncEnabled;
        const resolvedMarketplaceSyncIntervalSec = Math.min(marketplaceDoorDashSyncIntervalSec, marketplaceUberSyncIntervalSec);
        const soundRepeatCount = parseIntOr(repeatCountText, DEFAULT_APP_SETTINGS.soundRepeatCount);
        const marketplaceUberSoundRepeatCount = parseIntOr(uberRepeatCountText, DEFAULT_APP_SETTINGS.marketplaceUberSoundRepeatCount);
        const marketplaceDoorDashSoundRepeatCount = parseIntOr(doorDashRepeatCountText, DEFAULT_APP_SETTINGS.marketplaceDoorDashSoundRepeatCount);
        const callerIdPort = parseIntOr(callerIdPortText, DEFAULT_APP_SETTINGS.callerIdPort);
        const callerIdDisplaySeconds = parseIntOr(callerIdDisplaySecondsText, DEFAULT_APP_SETTINGS.callerIdDisplaySeconds);
        const callerIdSipResponses = callerIdSipResponsesText.split(',').map(s => s.trim()).filter(s => s.length > 0);
        const printerDelayPrintSec = parseIntOr(printerDelayPrintSecText, DEFAULT_APP_SETTINGS.printerDelayPrintSec);
        const printerClaimDelaySec = parseIntOr(printerClaimDelaySecText, DEFAULT_APP_SETTINGS.printerClaimDelaySec);

        if (refreshIntervalSec < 5 || refreshIntervalSec > 600) {
            Alert.alert('Invalid refresh interval', 'Please enter a value between 5 and 600 seconds.');
            return;
        }
        if (marketplaceDoorDashSyncIntervalSec < 5 || marketplaceDoorDashSyncIntervalSec > 600) {
            Alert.alert('Invalid DoorDash interval', 'Please enter a value between 5 and 600 seconds.');
            return;
        }
        if (marketplaceUberSyncIntervalSec < 5 || marketplaceUberSyncIntervalSec > 600) {
            Alert.alert('Invalid Uber Eats interval', 'Please enter a value between 5 and 600 seconds.');
            return;
        }
        const isValidMarketplaceSyncTime = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
        const marketplaceSyncStartMinutes = Number(marketplaceSyncStartTime.slice(0, 2)) * 60 + Number(marketplaceSyncStartTime.slice(3, 5));
        const marketplaceSyncEndMinutes = Number(marketplaceSyncEndTime.slice(0, 2)) * 60 + Number(marketplaceSyncEndTime.slice(3, 5));
        if (!isValidMarketplaceSyncTime(marketplaceSyncStartTime) || !isValidMarketplaceSyncTime(marketplaceSyncEndTime) || marketplaceSyncStartMinutes >= marketplaceSyncEndMinutes) {
            Alert.alert('Invalid marketplace sync window', 'Set a start and end time in HH:MM format, with the end time after the start time.');
            return;
        }
        let resolvedDoorDashCustomServerUrl = normalizeMarketplaceCustomServerUrlInput(marketplaceDoorDashCustomServerUrl);
        if (marketplaceDoorDashFetchMode === 'custom') {
            const parsed = parseMarketplaceCustomServerUrl(marketplaceDoorDashCustomServerUrl);
            if (!parsed.ok) {
                Alert.alert('Invalid DoorDash custom server', parsed.error);
                return;
            }
            resolvedDoorDashCustomServerUrl = parsed.url;
        }
        let resolvedUberCustomServerUrl = normalizeMarketplaceCustomServerUrlInput(marketplaceUberCustomServerUrl);
        if (marketplaceUberFetchMode === 'custom') {
            const parsed = parseMarketplaceCustomServerUrl(marketplaceUberCustomServerUrl);
            if (!parsed.ok) {
                Alert.alert('Invalid Uber Eats custom server', parsed.error);
                return;
            }
            resolvedUberCustomServerUrl = parsed.url;
        }
        if ([soundRepeatCount, marketplaceUberSoundRepeatCount, marketplaceDoorDashSoundRepeatCount].some(count => count < 1 || count > 10)) {
            Alert.alert('Invalid play count', 'Please enter a value between 1 and 10.');
            return;
        }
        if (printerDelayPrintSec < 0 || printerDelayPrintSec > 120) {
            Alert.alert('Invalid print delay', 'Please enter a value between 0 and 120 seconds.');
            return;
        }

        if (printerClaimDelaySec < 0 || printerClaimDelaySec > 120) {
            Alert.alert('Invalid claim delay', 'Please enter a value between 0 and 120 seconds.');
            return;
        }

        const normalizeTimeInput = (value?: string | null) => {
            const normalized = value?.trim() || '';
            if (!normalized) return null;
            return normalized;
        };

        const normalizedAssignments = printerSectionAssignments.map((assignment) => ({
            ...assignment,
            sectionName: assignment.isDefault ? 'Default' : assignment.sectionName.trim(),
            template: (assignment.template === 'customer-copy' ? 'customer-copy' : 'kitchen') as 'customer-copy' | 'kitchen',
            enabledFromTime: normalizeTimeInput(assignment.enabledFromTime),
            enabledToTime: normalizeTimeInput(assignment.enabledToTime),
        }));
        const ticketFromTime = normalizeTimeInput(instoreInstantTicketEnabledFromTime);
        const ticketToTime = normalizeTimeInput(instoreInstantTicketEnabledToTime);
        if ((!!ticketFromTime !== !!ticketToTime) || [ticketFromTime, ticketToTime].some((value) => !!value && !normalizeTimeWindowValue(value))) {
            Alert.alert('Invalid instant ticket time window', 'Set both From and To times in 24-hour HH:MM format, or leave both blank to always print.');
            return;
        }
        const receiptFromTime = normalizeTimeInput(instoreCustomerReceiptEnabledFromTime);
        const receiptToTime = normalizeTimeInput(instoreCustomerReceiptEnabledToTime);
        if ((!!receiptFromTime && !receiptToTime) || (!receiptFromTime && !!receiptToTime) || [receiptFromTime, receiptToTime].some((value) => !!value && !/^\d{2}:\d{2}$/.test(value))) {
            Alert.alert('Invalid customer receipt time window', 'Set both From and To times in HH:MM format, or leave both blank to always print.');
            return;
        }
        const nonDefaultAssignments = normalizedAssignments.filter((assignment) => !assignment.isDefault);
        const missingSectionName = nonDefaultAssignments.find((assignment) => !assignment.sectionName);
        if (missingSectionName) {
            Alert.alert('Missing section name', 'Each section printer rule needs a section name.');
            return;
        }

        const duplicateSection = nonDefaultAssignments.find((assignment, index) => (
            nonDefaultAssignments.findIndex((candidate) => candidate.sectionName.trim().toLowerCase() === assignment.sectionName.trim().toLowerCase()) !== index
        ));
        if (duplicateSection) {
            Alert.alert('Duplicate section', `Section "${duplicateSection.sectionName}" is listed more than once.`);
            return;
        }

        const invalidTimeWindow = normalizedAssignments.find((assignment) => {
            const values = [assignment.enabledFromTime, assignment.enabledToTime].filter(Boolean);
            return values.some((value) => !/^\d{2}:\d{2}$/.test(value!));
        });
        if (invalidTimeWindow) {
            Alert.alert('Invalid time window', 'Use 24-hour time in HH:MM format, for example 17:00 or 20:00.');
            return;
        }

        const halfFilledTimeWindow = normalizedAssignments.find((assignment) => (
            (!!assignment.enabledFromTime && !assignment.enabledToTime)
            || (!assignment.enabledFromTime && !!assignment.enabledToTime)
        ));
        if (halfFilledTimeWindow) {
            Alert.alert('Incomplete time window', 'Set both From and To times, or leave both blank to always print.');
            return;
        }

        try {
            setSaving(true);
            await saveSettings({
                ...currentSettings,
                refreshIntervalSec,
                registerName,
                soundEnabled,
                soundId,
                soundRepeatCount,
                marketplaceUberSoundEnabled,
                marketplaceUberSoundId,
                marketplaceUberSoundRepeatCount,
                marketplaceDoorDashSoundEnabled,
                marketplaceDoorDashSoundId,
                marketplaceDoorDashSoundRepeatCount,
                liveOrderCardLayout,
                liveOrderCardsPerScreen,
                liveOrderCardPreviewItems,
                marketplaceAutoSyncEnabled: resolvedMarketplaceAutoSyncEnabled,
                marketplaceSyncIntervalSec: resolvedMarketplaceSyncIntervalSec,
                marketplaceDoorDashSyncEnabled,
                marketplaceDoorDashSyncIntervalSec,
                marketplaceUberSyncEnabled,
                marketplaceUberSyncIntervalSec,
                marketplaceSyncStartTime,
                marketplaceSyncEndTime,
                marketplaceFetchMode: marketplaceDoorDashFetchMode === marketplaceUberFetchMode
                    ? marketplaceDoorDashFetchMode
                    : currentSettings.marketplaceFetchMode,
                marketplaceDoorDashFetchMode,
                marketplaceDoorDashCustomServerUrl: resolvedDoorDashCustomServerUrl,
                marketplaceUberFetchMode,
                marketplaceUberCustomServerUrl: resolvedUberCustomServerUrl,
                callerIdEnabled,
                aiCallAssistantEnabled,
                callerIdPort,
                callerIdDisplaySeconds,
                callerIdSipResponses,
                printerEnabled,
                printerAutoPrint,
                instoreOrderAutoPrintEnabled,
                instoreCustomerReceiptAutoPrintEnabled,
                instoreCustomerReceiptPrinterTarget,
                instoreCustomerReceiptEnabledFromTime: receiptFromTime,
                instoreCustomerReceiptEnabledToTime: receiptToTime,
                instoreInstantTicketEnabledFromTime: ticketFromTime,
                instoreInstantTicketEnabledToTime: ticketToTime,
                instoreInstantTicketEnabled,
                instoreInstantTicketPrinterTarget,
                cashDrawerEnabled,
                cashDrawerAutoOpenOnCash,
                cashDrawerPrinterTarget,
                cashDrawerPin,
                printerSelectedTarget,
                printerSaved,
                printerSectionAssignments: normalizedAssignments,
                printerDelayPrintSec,
                printerClaimDelaySec,
                printerPaperWidth,
                printerReceiptMode,
                printerHighQuality,
                printerDebugFooter,
            });
            if (
                marketplaceDoorDashFetchMode !== currentSettings.marketplaceDoorDashFetchMode
                || resolvedDoorDashCustomServerUrl !== currentSettings.marketplaceDoorDashCustomServerUrl
            ) {
                invalidateLocalMarketplaceSession('doordash');
            }
            if (
                marketplaceUberFetchMode !== currentSettings.marketplaceUberFetchMode
                || resolvedUberCustomServerUrl !== currentSettings.marketplaceUberCustomServerUrl
            ) {
                invalidateLocalMarketplaceSession('uber_eats');
            }
            Alert.alert('Saved', 'Settings updated.');
        } catch (e) {
            Alert.alert('Error', e instanceof Error ? e.message : 'Failed to save settings');
        } finally {
            setSaving(false);
        }
    };

    const handleExportSettings = async () => {
        if (settingsBackupBusy) return;
        setSettingsBackupBusy(true);
        try {
            const fileUri = await writeSavedSettingsBackupFile();
            if (!await Sharing.isAvailableAsync()) {
                throw new Error('Sharing is not available on this device');
            }
            await Sharing.shareAsync(fileUri, {
                mimeType: 'application/json',
                dialogTitle: 'Export POS settings',
            });
        } catch (error) {
            Alert.alert('Export settings failed', error instanceof Error ? error.message : 'Unable to export settings');
        } finally {
            setSettingsBackupBusy(false);
        }
    };

    const handleImportSettings = async () => {
        if (settingsBackupBusy) return;
        setSettingsBackupBusy(true);
        try {
            const importedSettings = await pickSettingsBackup();
            if (!importedSettings) return;
            Alert.alert(
                'Replace this tablet’s settings?',
                'This replaces the current local POS settings. It does not restore login, marketplace cookies, orders, or payment-terminal pairing.',
                [
                    { text: 'Cancel', style: 'cancel' },
                    {
                        text: 'Replace settings',
                        style: 'destructive',
                        onPress: () => {
                            setSettingsBackupBusy(true);
                            void saveSettings(importedSettings)
                                .then(() => Alert.alert('Settings imported', 'This tablet’s settings have been restored.'))
                                .catch((error) => Alert.alert('Import settings failed', error instanceof Error ? error.message : 'Unable to import settings'))
                                .finally(() => setSettingsBackupBusy(false));
                        },
                    },
                ],
            );
        } catch (error) {
            Alert.alert('Import settings failed', error instanceof Error ? error.message : 'Choose a valid POS settings backup file.');
        } finally {
            setSettingsBackupBusy(false);
        }
    };

    const renderSavedPrinters = (split: boolean) => (
        <View style={[styles.panelCard, { gap: 0, flex: split ? 1 : undefined, width: split ? undefined : '100%', minWidth: 0 }]}>
            <Text style={[styles.panelTitle, { fontSize: 18, marginBottom: 12 }]}>Saved printers</Text>
            {printerSaved.length === 0 ? <Text style={styles.helper}>No printers saved yet. Use discovery or add one manually above.</Text> : printerSaved.map((p, index) => {
                const isSelected = p.target === printerSelectedTarget;
                const address = p.ipAddress ? `${p.ipAddress}:${p.port ?? DEFAULT_MANUAL_PRINTER_PORT}` : (p.macAddress || p.bdAddress || p.target);
                return <View key={p.target} style={{ paddingVertical: 8, gap: 8, borderBottomWidth: index < printerSaved.length - 1 ? 1 : 0, borderColor: t.color.border }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                            <Text style={[styles.printerName, { fontSize: 15 }]}>{p.deviceName}</Text>
                            <Text style={{ color: t.color.muted, fontSize: 13, lineHeight: 18 }}>{isSimulatorPrinter(p) ? 'Preview only' : p.driver === 'sunmi' ? 'Sunmi built-in printer' : address}</Text>
                        </View>
                        {isSelected ? <View style={{ backgroundColor: t.color.primaryTint, borderRadius: 7, paddingHorizontal: 10, paddingVertical: 7 }}><Text style={{ color: t.color.primary, fontSize: 12, fontWeight: '700' }}>Default</Text></View> : <Button mode="outlined" labelStyle={{ fontSize: 13 }} contentStyle={{ minHeight: 44 }} onPress={() => { setPrinterSelectedTarget(p.target); updatePrinterAssignmentTarget(defaultPrinterAssignmentId, p.target); }}>Set default</Button>}
                    </View>
                    <View style={[styles.savedPrinterActions, { borderTopWidth: 1, borderColor: t.color.border }]}>
                        {p.driver === 'rawTcp' || p.driver === 'simulator' || p.driver === 'sunmi' ? <Button mode="outlined" labelStyle={{ fontSize: 13 }} contentStyle={{ minHeight: 44 }} onPress={() => { startEditingManualPrinter(p); setActiveDialog('printer'); }}>Edit</Button> : null}
                        <Button mode="outlined" textColor={t.color.danger} style={{ backgroundColor: t.color.dangerTint }} labelStyle={{ fontSize: 13 }} contentStyle={{ minHeight: 44 }} onPress={() => removeSavedPrinter(p.target)}>Remove</Button>
                    </View>
                </View>;
            })}
        </View>
    );

    const saveSharedStoreInfo = async () => {
        try {
            setSaving(true);
            const saved = await saveStoreInfo({ ...storeInfo, shopName: storeInfo.shopName.trim() });
            setStoreInfo(saved);
            setActiveDialog(null);
            Alert.alert('Saved', 'Store information updated for all registers.');
        } catch (error) {
            Alert.alert('Save failed', error instanceof Error ? error.message : 'Unable to update store information.');
        } finally { setSaving(false); }
    };

    const saveSharedStoreHours = async () => {
        for (const { key, label } of STORE_HOURS_DAYS) {
            const day = storeHours[key];
            if (day && (!isValidTimeString(day.open) || !isValidTimeString(day.close))) {
                Alert.alert('Invalid time', `Enter valid HH:mm times for ${label} (for example 11:00 and 20:30).`);
                return;
            }
        }
        try {
            setSaving(true);
            const saved = await saveStoreHoursSettings(storeHours, showOpeningHours);
            setStoreHours(saved.storeHours);
            setShowOpeningHours(saved.showOpeningHours);
            setActiveDialog(null);
            Alert.alert('Saved', 'Store opening hours updated for website and online orders.');
        } catch (error) {
            Alert.alert('Save failed', error instanceof Error ? error.message : 'Unable to update store opening hours.');
        } finally { setSaving(false); }
    };

    const applySameStoreHoursToAll = () => {
        const source = storeHours['1'] ?? storeHours['0'] ?? { open: '10:00', close: '21:00' };
        const next: StoreHours = {};
        for (const [k, v] of Object.entries(storeHours)) {
            if (isDateOverrideKey(k)) next[k] = v;
        }
        for (let i = 0; i <= 6; i++) {
            next[String(i)] = { ...source };
        }
        setStoreHours(next);
    };

    const handleCustomDatePickerChange = (_event: DateTimePickerEvent, selectedDate?: Date) => {
        if (Platform.OS !== 'ios') setShowCustomDatePicker(false);
        if (!selectedDate) return;
        const { dateStr } = getStoreDateContext(selectedDate);
        setCustomHourDate(dateStr);
    };

    const addOrUpdateCustomStoreHoursDate = () => {
        const trimmedDate = customHourDate.trim();
        if (!isValidDateString(trimmedDate)) {
            Alert.alert('Invalid date', 'Enter a valid date in YYYY-MM-DD format (for example 2026-12-25).');
            return;
        }
        if (!customHourClosed && (!isValidTimeString(customHourOpen) || !isValidTimeString(customHourClose))) {
            Alert.alert('Invalid time', 'Enter valid HH:mm open and close times (for example 12:00 and 16:00).');
            return;
        }
        setStoreHours((prev) => ({
            ...prev,
            [trimmedDate]: customHourClosed ? null : { open: customHourOpen.trim(), close: customHourClose.trim() },
        }));
    };

    const removeCustomStoreHoursDate = (date: string) => {
        setStoreHours((prev) => {
            const next = { ...prev };
            delete next[date];
            return next;
        });
    };

    return (
        <View style={styles.screen}>
            <WorkspaceHeader title="Settings" />
            <ScrollView contentContainerStyle={[styles.container, { padding: compact ? 12 : 16 }]}>
              <View style={styles.sectionGrid}>

                <SettingsSectionCard
                    title="Catalogue"
                    description="Manage categories, products, layouts, and add-ons in smaller focused tools."
                >
                    <SettingsActionTile title="Store information" description={storeInfo.shopName} icon="storefront-outline" onPress={() => setActiveDialog('storeInfo')} />
                    <SettingsActionTile
                        title="Store opening hours"
                        description={summarizeTodayStoreHours(storeHours, showOpeningHours)}
                        icon="clock-outline"
                        onPress={() => setActiveDialog('storeHours')}
                    />
                    <SettingsActionTile
                        title="Menu products & categories"
                        description="Products, categories, and pricing"
                        icon="silverware-fork-knife"
                        onPress={() => router.push('/menu-management')}
                    />
                    <SettingsActionTile
                        title="Add-on groups"
                        description="Modifier groups and add-on items"
                        icon="shape-outline"
                        onPress={() => router.push('/addons-management')}
                    />
                    <SettingsActionTile
                        title="POS layout"
                        description="Category groups, colors, and button order"
                        icon="view-dashboard-outline"
                        onPress={() => router.push('/pos-layout-settings')}
                    />
                </SettingsSectionCard>

                <SettingsSectionCard
                    title="Register"
                    description="Refresh, notifications, marketplace sync, and caller identification."
                >
                    <SettingsActionTile
                        title="Refresh interval"
                        description={refreshSummary}
                        icon="refresh"
                        onPress={() => setActiveDialog('refresh')}
                    />
                    <SettingsActionTile
                        title="Order sound"
                        description={soundSummary}
                        icon="volume-high"
                        onPress={() => setActiveDialog('sound')}
                    />
                    {(['uberSound', 'doorDashSound'] as const).map(key => {
                        const alarm = marketplaceSoundControls[key];
                        const label = SOUND_OPTIONS.find(option => option.id === alarm.soundId)?.label ?? alarm.soundId;
                        return <SettingsActionTile key={key} title={`${alarm.label} alarm`} description={alarm.enabled ? `${label} • ${alarm.repeats} plays` : 'Disabled'} icon="bell-ring-outline" onPress={() => setActiveDialog(key)} />;
                    })}
                    <SettingsActionTile
                        title="Live order cards"
                        description={liveOrdersSummary}
                        icon="view-carousel-outline"
                        onPress={() => setActiveDialog('liveOrders')}
                    />
                    <SettingsActionTile
                        title="Marketplace auto-sync"
                        description={marketplaceSummary}
                        icon="sync"
                        onPress={() => setActiveDialog('marketplace')}
                    />
                    <SettingsActionTile
                        title="Caller ID listener"
                        description={callerIdSummary}
                        icon="phone-in-talk-outline"
                        onPress={() => setActiveDialog('callerId')}
                    />
                </SettingsSectionCard>

                <SettingsSectionCard title="Printing" description="Kitchen printers, section routing, receipts, and diagnostics.">
                    <SettingsActionTile
                        title="Kitchen printer"
                        description={printerSummary}
                        icon="printer"
                        onPress={() => setActiveDialog('printer')}
                    />
                    <SettingsActionTile title="Section routing" description="Fried, grilled and till" icon="source-branch" onPress={() => setActiveDialog('routing')} />
                    <SettingsActionTile title="Receipt options" description="Automatic printing and receipts" icon="receipt-text-outline" onPress={() => setActiveDialog('receipts')} />
                    <SettingsActionTile title="Cash drawer" description={cashDrawerSummary} icon="cash-register" onPress={() => setActiveDialog('cashDrawer')} />
                    <SettingsActionTile
                        title="Print diagnostics"
                        description={printerDebugFooter ? 'Diagnostic footer enabled' : 'Diagnostic footer disabled'}
                        icon="text-box-search-outline"
                        onPress={() => setActiveDialog('printDiagnostics')}
                    />
                </SettingsSectionCard>

                <SettingsSectionCard
                    title="Storage & integrations"
                    description="Manage transient POS data and settings backups for this tablet."
                >
                    <SettingsActionTile
                        title="Refresh POS catalogue"
                        description="Reload products, options, promotions, and layouts"
                        icon="database-remove-outline"
                        onPress={handleClearPosCache}
                    />
                    <SettingsActionTile
                        title="Export POS settings"
                        description="Save this tablet’s settings as a JSON backup"
                        icon="file-export-outline"
                        onPress={handleExportSettings}
                    />
                    <SettingsActionTile
                        title="Import POS settings"
                        description="Restore a previously exported settings backup"
                        icon="file-import-outline"
                        onPress={handleImportSettings}
                    />

                    <SettingsActionTile
                        title="Smartpay POS pairing"
                        description="Manage payment terminal connection"
                        icon="credit-card-outline"
                        onPress={() => router.push('/POS-intergation')}
                    />
                </SettingsSectionCard>
              </View>





                <SettingsEditor pending={saving} visible={editorOpen} page={printerPage} wide title={activeDialog ? SETTINGS_MODAL_TITLES[activeDialog] : 'Settings'} onCancel={cancelEditor} onDone={activeDialog === 'storeInfo' ? () => void saveSharedStoreInfo() : activeDialog === 'storeHours' ? () => void saveSharedStoreHours() : () => setActiveDialog(null)} primaryLabel={activeDialog === 'storeInfo' ? 'Save store information' : activeDialog === 'storeHours' ? 'Save store hours' : 'Done'} primaryDisabled={activeDialog === 'storeInfo' && !storeInfo.shopName.trim()}>
                    {printerPage && <ChoiceTabs value={activeDialog || 'printer'} onValueChange={(value) => setActiveDialog(value as SettingsDialogKey)} buttons={[
                        { value: 'printer', label: 'Connections' }, { value: 'savedPrinters', label: 'Saved printers' }, { value: 'routing', label: 'Section routing' }, { value: 'receipts', label: 'Receipt options' }, { value: 'cashDrawer', label: 'Cash drawer' }, ...(JOURNAL_LOGS_ENABLED ? [{ value: 'journal', label: 'Journal' }] : []),
                    ]} />}
                    <View style={{ gap: 16, paddingTop: printerPage ? 20 : 0 }}>
                            {activeDialog === 'refresh' && (
                                <>
                                    <FormField
                                        mode="outlined"
                                        label="Refresh interval (seconds)"
                                        value={refreshIntervalSecText}
                                        onChangeText={setRefreshIntervalSecText}
                                        keyboardType="number-pad"
                                        style={styles.input}
                                    />
                                    <Text style={styles.helper}>Min 5, max 600.</Text>
                                </>
                            )}

                            {activeDialog === 'callerId' && (
                                <>
                                    <View style={styles.switchRow}>
                                        <Text style={styles.label}>Enable caller ID listener</Text>
                                        <Switch value={callerIdEnabled} onValueChange={setCallerIdEnabled} />
                                    </View>
                                    <Text style={styles.panelDescription}>
                                        Listen for SIP UDP INVITEs on this device to display caller ID.
                                    </Text>

                                    <View style={[styles.switchRow, { marginTop: 16 }]}>
                                        <Text style={styles.label}>Enable AI Call Assistant</Text>
                                        <Switch
                                            value={aiCallAssistantEnabled}
                                            onValueChange={setAiCallAssistantEnabled}
                                            disabled={!callerIdEnabled}
                                        />
                                    </View>
                                    <Text style={styles.panelDescription}>
                                        Bridge incoming calls to the OpenAI Realtime API so the AI agent can take orders. Requires Caller ID listener to be enabled.
                                    </Text>

                                    <FormField
                                        mode="outlined"
                                        label="UDP Port"
                                        value={callerIdPortText}
                                        onChangeText={setCallerIdPortText}
                                        keyboardType="number-pad"
                                        style={styles.input}
                                    />
                                    <Text style={styles.helper}>Usually 5060.</Text>

                                    <FormField
                                        mode="outlined"
                                        label="Display duration (seconds)"
                                        value={callerIdDisplaySecondsText}
                                        onChangeText={setCallerIdDisplaySecondsText}
                                        keyboardType="number-pad"
                                        style={styles.input}
                                    />
                                    <Text style={styles.helper}>How long the notification stays on screen.</Text>

                                    <FormField
                                        mode="outlined"
                                        label="SIP Responses (comma separated)"
                                        value={callerIdSipResponsesText}
                                        onChangeText={setCallerIdSipResponsesText}
                                        style={styles.input}
                                        autoCapitalize="none"
                                        placeholder="e.g. 100 Trying, 180 Ringing"
                                    />
                                    <Button mode="text" icon={callerDiagnosticsExpanded ? 'chevron-down' : 'chevron-right'} style={{ alignSelf: 'flex-start' }} onPress={() => setCallerDiagnosticsExpanded((value) => !value)}>Diagnostics</Button>
                                    {callerDiagnosticsExpanded && (                                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                                        {[
                                            { label: 'None', value: '' },
                                            { label: 'Trying', value: '100 Trying' },
                                            { label: 'Ringing', value: '180 Ringing' },
                                            { label: 'Trying + Ringing', value: '100 Trying, 180 Ringing' },
                                            { label: 'OK', value: '200 OK' },
                                            { label: 'Trying + OK', value: '100 Trying, 200 OK' },
                                            { label: 'Busy (486)', value: '486 Busy Here' },
                                            { label: 'Unavailable (480)', value: '480 Temporarily Unavailable' },
                                        ].map((preset) => (
                                            <SettingsChoice key={preset.value} selected={callerIdSipResponsesText === preset.value} contentStyle={{ minHeight: 48 }} onPress={() => setCallerIdSipResponsesText(preset.value)}>{preset.label}</SettingsChoice>
                                        ))}
                                    </View>)}

                                </>
                            )}

                            {marketplaceSoundEditor && (
                                <>
                                    <Text style={styles.helper}>Independent of online orders and the other marketplace. Applies on this device, even when auto-print is off.</Text>
                                    <View style={styles.switchRow}>
                                        <Text style={styles.label}>{marketplaceSoundEditor.label} sound alarm</Text>
                                        <Switch accessibilityLabel={`${marketplaceSoundEditor.label} sound alarm`} value={marketplaceSoundEditor.enabled} onValueChange={marketplaceSoundEditor.setEnabled} />
                                    </View>
                                    <Button mode="outlined" style={styles.selectButton} onPress={() => setSelection({ title: `Choose ${marketplaceSoundEditor.label} sound`, value: marketplaceSoundEditor.soundId, options: SOUND_OPTIONS.map(option => ({ value: option.id, label: option.label })), onSelect: value => marketplaceSoundEditor.setSoundId(value as SoundId) })}>
                                        {SOUND_OPTIONS.find(option => option.id === marketplaceSoundEditor.soundId)?.label ?? marketplaceSoundEditor.soundId}
                                    </Button>
                                    <FormField mode="outlined" label="Play times" value={marketplaceSoundEditor.repeats} onChangeText={marketplaceSoundEditor.setRepeats} keyboardType="number-pad" style={styles.input} />
                                    <Text style={styles.helper}>1 to 10 plays. New order alarms use a 1 second gap between plays.</Text>
                                    <Button mode="contained-tonal" style={styles.previewButton} onPress={() => playNewOrderSound({ soundId: marketplaceSoundEditor.soundId, repeatCount: parseIntOr(marketplaceSoundEditor.repeats, 3), delayMs: 1000 })}>Preview sound</Button>
                                </>
                            )}

                            {activeDialog === 'sound' && (
                                <>
                                    <View style={styles.switchRow}>
                                        <Text style={styles.label}>Sound notifications</Text>
                                        <Switch value={soundEnabled} onValueChange={setSoundEnabled} />
                                    </View>

                                    <Button mode="outlined" onPress={openSoundPicker} style={styles.selectButton}>
                                        {selectedSoundLabel}
                                    </Button>
                                    <Text style={styles.helper}>Tap to change.</Text>

                                    <FormField
                                        mode="outlined"
                                        label="Play times"
                                        value={repeatCountText}
                                        onChangeText={setRepeatCountText}
                                        keyboardType="number-pad"
                                        style={styles.input}
                                    />
                                    <Text style={styles.helper}>1 to 10 with a 2 second gap between plays.</Text>

                                    <Button mode="contained-tonal" onPress={handlePreview} style={styles.previewButton}>
                                        Preview sound
                                    </Button>
                                </>
                            )}

                            {activeDialog === 'liveOrders' && (
                                <>
                                    <Text style={styles.label}>Display mode</Text>
                                    <View style={styles.buttonGroup}>
                                        <SettingsChoice
                                            selected={liveOrderCardLayout === 'vertical'}
                                            onPress={() => setLiveOrderCardLayout('vertical')}
                                            style={styles.flexButton}
                                        >
                                            Vertical
                                        </SettingsChoice>
                                        <SettingsChoice
                                            selected={liveOrderCardLayout === 'horizontal'}
                                            onPress={() => setLiveOrderCardLayout('horizontal')}
                                            style={styles.flexButton}
                                        >
                                            Horizontal
                                        </SettingsChoice>
                                    </View>
                                    <Text style={styles.helper}>Vertical uses compact queue cards with horizontal scrolling. Horizontal keeps the full-width row list.</Text>

                                    {liveOrderCardLayout === 'vertical' && (
                                        <>
                                            <Text style={[styles.label, { marginTop: 16 }]}>Cards per screen (Landscape)</Text>
                                            <View style={styles.buttonGroup}>
                                                <SettingsChoice
                                                    selected={liveOrderCardsPerScreen === 3}
                                                    onPress={() => setLiveOrderCardsPerScreen(3)}
                                                    style={styles.flexButton}
                                                >
                                                    3
                                                </SettingsChoice>
                                                <SettingsChoice
                                                    selected={liveOrderCardsPerScreen === 4}
                                                    onPress={() => setLiveOrderCardsPerScreen(4)}
                                                    style={styles.flexButton}
                                                >
                                                    4
                                                </SettingsChoice>
                                            </View>
                                        </>
                                    )}

                                    <Text style={[styles.label, { marginTop: 16 }]}>Items to preview</Text>
                                    <View style={styles.buttonGroup}>
                                        {[3, 5, 8, 12].map((num) => (
                                            <SettingsChoice
                                                key={num}
                                                selected={liveOrderCardPreviewItems === num}
                                                onPress={() => setLiveOrderCardPreviewItems(num)}
                                                style={styles.flexButton}
                                            >
                                                {num}
                                            </SettingsChoice>
                                        ))}
                                    </View>
                                    <Text style={styles.helper}>Number of items shown on the card before truncating.</Text>
                                </>
                            )}

                            {activeDialog === 'marketplace' && (
                                <View style={{ gap: 18 }}>
                                    {[
                                        {
                                            name: 'DoorDash',
                                            enabled: marketplaceDoorDashSyncEnabled,
                                            setEnabled: setMarketplaceDoorDashSyncEnabled,
                                            interval: marketplaceDoorDashSyncIntervalSecText,
                                            setInterval: setMarketplaceDoorDashSyncIntervalSecText,
                                            fetchMode: marketplaceDoorDashFetchMode,
                                            setFetchMode: setMarketplaceDoorDashFetchMode,
                                            customServerUrl: marketplaceDoorDashCustomServerUrl,
                                            setCustomServerUrl: setMarketplaceDoorDashCustomServerUrl,
                                        },
                                        {
                                            name: 'Uber Eats',
                                            enabled: marketplaceUberSyncEnabled,
                                            setEnabled: setMarketplaceUberSyncEnabled,
                                            interval: marketplaceUberSyncIntervalSecText,
                                            setInterval: setMarketplaceUberSyncIntervalSecText,
                                            fetchMode: marketplaceUberFetchMode,
                                            setFetchMode: setMarketplaceUberFetchMode,
                                            customServerUrl: marketplaceUberCustomServerUrl,
                                            setCustomServerUrl: setMarketplaceUberCustomServerUrl,
                                        },
                                    ].map((provider) => {
                                        const customValidation = provider.fetchMode === 'custom' && provider.customServerUrl.trim().length > 0
                                            ? parseMarketplaceCustomServerUrl(provider.customServerUrl)
                                            : null;
                                        return (
                                            <View
                                                key={provider.name}
                                                style={{
                                                    borderWidth: 1,
                                                    borderColor: t.color.border,
                                                    borderRadius: t.radius.card,
                                                    padding: 14,
                                                    backgroundColor: t.color.surface,
                                                    gap: 12,
                                                }}
                                            >
                                                <View style={{ flexDirection: compact ? 'column' : 'row', gap: 16 }}>
                                                    <View style={{ flex: 1, minHeight: 56, borderBottomWidth: 1, borderColor: t.color.border, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                                                        <Text style={{ fontWeight: '700', fontSize: 15, color: t.color.text }}>{provider.name} auto-sync</Text>
                                                        <Switch accessibilityLabel={`${provider.name} enabled`} value={provider.enabled} onValueChange={provider.setEnabled} />
                                                    </View>
                                                    <View style={{ flex: 1 }}>
                                                        <FormField label={`${provider.name} interval (seconds)`} value={provider.interval} onChangeText={provider.setInterval} keyboardType="number-pad" disabled={!provider.enabled} />
                                                        {syncPresetsExpanded && <View style={[styles.chipRow, { marginTop: 8 }]}>{[5, 15, 30, 60, 120].map((interval) => <SettingsChoice key={interval} selected={provider.interval === String(interval)} disabled={!provider.enabled} onPress={() => provider.setInterval(String(interval))}>{interval}s</SettingsChoice>)}</View>}
                                                    </View>
                                                </View>
                                                <View style={{ gap: 6 }}>
                                                    <Text style={styles.label}>{provider.name} request mode</Text>
                                                    <View style={styles.buttonGroup}>
                                                        <SettingsChoice selected={provider.fetchMode === 'local'} onPress={() => provider.setFetchMode('local')}>Local device</SettingsChoice>
                                                        <SettingsChoice selected={provider.fetchMode === 'api'} onPress={() => provider.setFetchMode('api')}>Server</SettingsChoice>
                                                        <SettingsChoice selected={provider.fetchMode === 'custom'} onPress={() => provider.setFetchMode('custom')}>Custom server</SettingsChoice>
                                                    </View>
                                                </View>
                                                {provider.fetchMode === 'custom' && (
                                                    <View style={{ gap: 6 }}>
                                                        <FormField
                                                            label={`${provider.name} custom server URL or IP`}
                                                            value={provider.customServerUrl}
                                                            onChangeText={provider.setCustomServerUrl}
                                                            placeholder="http://localhost:3001 or 192.168.1.50:3001"
                                                            autoCapitalize="none"
                                                            autoCorrect={false}
                                                            keyboardType="url"
                                                        />
                                                        {customValidation && !customValidation.ok ? (
                                                            <Text style={[styles.helper, { color: t.color.danger }]}>{customValidation.error}</Text>
                                                        ) : (
                                                            <Text style={styles.helper}>
                                                                {customValidation?.ok
                                                                    ? `Requests will route to ${customValidation.url}`
                                                                    : 'Enter localhost, a LAN IP, or a remote URL (for example http://localhost:3001 or 192.168.1.50:3001).'}
                                                            </Text>
                                                        )}
                                                    </View>
                                                )}
                                            </View>
                                        );
                                    })}
                                    <View style={{ flexDirection: compact ? 'column' : 'row', gap: 20 }}><FormField style={{ flex: 1 }} label="Opening time" value={marketplaceSyncStartTime} onChangeText={setMarketplaceSyncStartTime} placeholder="11:00" /><FormField style={{ flex: 1 }} label="Closing time" value={marketplaceSyncEndTime} onChangeText={setMarketplaceSyncEndTime} placeholder="20:30" /></View>
                                    <Button mode="text" style={{ alignSelf: 'flex-start' }} icon={syncPresetsExpanded ? 'chevron-down' : 'chevron-right'} onPress={() => setSyncPresetsExpanded((value) => !value)}>Interval presets & details</Button>
                                    {syncPresetsExpanded && <Text style={styles.helper}>Checks every 5 to 600 seconds. Uses Melbourne time, from opening up to closing. Manual refresh is always available. Each provider independently follows its request mode across auto-sync and manual marketplace views: Server uses the default web API, Local device sends requests directly from this tablet with a session held in memory for up to one hour, and Custom server routes that provider to your entered URL or IP.</Text>}
                                </View>
                            )}

                            {activeDialog === 'printDiagnostics' && (
                                <>
                                    <FormField
                                        mode="outlined"
                                        label="Register name"
                                        value={registerName}
                                        onChangeText={setRegisterName}
                                        autoCapitalize="words"
                                        style={styles.input}
                                    />
                                    <Text style={styles.helper}>Optional name used to identify this POS register in diagnostic output.</Text>

                                    <View style={[styles.switchRow, { marginTop: 16 }]}>
                                        <Text style={styles.label}>Print diagnostic footer</Text>
                                        <Switch value={printerDebugFooter} onValueChange={setPrinterDebugFooter} />
                                    </View>
                                    <Text style={styles.helper}>Adds diagnostic details to kitchen tickets. Leave off during normal service.</Text>
                                </>
                            )}

                            {activeDialog === 'storeInfo' && (
                                <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 20, rowGap: 16 }}>
                                    {([['shopName', 'Shop name'], ['legalName', 'Legal company name'], ['abn', 'ABN'], ['addressLine1', 'Address line 1'], ['addressLine2', 'Address line 2'], ['phone', 'Phone'], ['website', 'Website'], ['logoUrl', 'Logo URL'], ['openingHours', 'Opening hours']] as Array<[keyof StoreInfo, string]>).map(([key, label]) => (
                                        <View key={key} style={{ width: windowWidth < 750 ? '100%' : '48%' }}>{key === 'logoUrl' ? <View style={styles.input}><Text style={{ fontSize: 14, fontWeight: '700', color: t.color.text, marginBottom: 6 }}>{label}</Text><View style={{ height: 48, overflow: 'hidden', borderRadius: t.radius.control, borderWidth: 1, borderColor: t.color.border, backgroundColor: t.color.surface }}><NativeTextInput key="store-logo-single-line" accessibilityLabel={label} value={storeInfo.logoUrl} onChangeText={(value) => setStoreInfo((current) => ({ ...current, logoUrl: value }))} multiline={false} numberOfLines={1} scrollEnabled autoCapitalize="none" autoCorrect={false} keyboardType="url" style={{ height: 46, paddingHorizontal: 14, paddingVertical: 0, fontSize: 16, color: t.color.text }} /></View></View> : <FormField mode="outlined" label={label} value={storeInfo[key]} onChangeText={(value) => setStoreInfo((current) => ({ ...current, [key]: value }))} multiline={key === 'openingHours'} numberOfLines={key === 'openingHours' ? 4 : 1} scrollEnabled style={[styles.input, key === 'openingHours' && { height: 105 }]} />}</View>
                                    ))}
                                    <Text style={styles.helper}>This shared information syncs to all online POS registers. Opening hours are stored for future use and are not printed on receipts.</Text>

                                </View>
                            )}

                            {activeDialog === 'storeHours' && (
                                <View style={{ gap: 16 }}>
                                    <View style={styles.panelCard}>
                                        <View style={styles.switchRow}>
                                            <View style={{ flex: 1, paddingRight: 12 }}>
                                                <Text style={styles.label}>Show opening hours on home page</Text>
                                                <Text style={styles.helper}>Controls whether the Opening Hours section is visible on the customer website home page.</Text>
                                            </View>
                                            <Switch value={showOpeningHours} onValueChange={setShowOpeningHours} />
                                        </View>
                                    </View>

                                    <View style={styles.panelCard}>
                                        <View style={[styles.panelHeader, { flexDirection: compact ? 'column' : 'row', justifyContent: 'space-between', alignItems: compact ? 'flex-start' : 'center', gap: 12 }]}>
                                            <View style={{ flex: 1 }}>
                                                <Text style={[styles.panelTitle, { fontSize: 17 }]}>Weekly default hours</Text>
                                                <Text style={styles.panelDescription}>Online orders are accepted during open hours; outside these hours customers can pre-order.</Text>
                                            </View>
                                            <Button mode="outlined" onPress={applySameStoreHoursToAll}>Use Mon hours for all</Button>
                                        </View>
                                        <View style={{ gap: 12 }}>
                                            {STORE_HOURS_DAYS.map(({ key, label }) => {
                                                const dayHours = storeHours[key];
                                                const isOpen = !!dayHours;
                                                return (
                                                    <View
                                                        key={key}
                                                        style={{
                                                            flexDirection: compact ? 'column' : 'row',
                                                            alignItems: compact ? 'stretch' : 'center',
                                                            gap: compact ? 12 : 28,
                                                            paddingVertical: 10,
                                                            borderBottomWidth: 1,
                                                            borderColor: t.color.border,
                                                        }}
                                                    >
                                                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minWidth: compact ? undefined : 210, paddingRight: compact ? 0 : 8 }}>
                                                            <Text style={[styles.label, { fontSize: 15 }]}>{label}</Text>
                                                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                                                <Text style={{ color: isOpen ? t.color.primary : t.color.muted, fontSize: 13, fontWeight: '600' }}>
                                                                    {isOpen ? 'Open' : 'Closed'}
                                                                </Text>
                                                                <Switch
                                                                    value={isOpen}
                                                                    onValueChange={(nextOpen) => {
                                                                        const fallback = storeHours['1'] ?? storeHours['0'] ?? { open: '10:00', close: '21:00' };
                                                                        setStoreHours((prev) => ({
                                                                            ...prev,
                                                                            [key]: nextOpen ? { ...fallback } : null,
                                                                        }));
                                                                    }}
                                                                />
                                                            </View>
                                                        </View>
                                                        {isOpen && dayHours ? (
                                                            <View style={{ flex: 1, flexDirection: 'row', gap: 12 }}>
                                                                <FormField
                                                                    style={{ flex: 1 }}
                                                                    label="Open (HH:mm)"
                                                                    value={dayHours.open}
                                                                    placeholder="11:00"
                                                                    onChangeText={(value) =>
                                                                        setStoreHours((prev) => ({
                                                                            ...prev,
                                                                            [key]: { open: value, close: prev[key]?.close ?? '21:00' },
                                                                        }))
                                                                    }
                                                                />
                                                                <FormField
                                                                    style={{ flex: 1 }}
                                                                    label="Close (HH:mm)"
                                                                    value={dayHours.close}
                                                                    placeholder="20:30"
                                                                    onChangeText={(value) =>
                                                                        setStoreHours((prev) => ({
                                                                            ...prev,
                                                                            [key]: { open: prev[key]?.open ?? '10:00', close: value },
                                                                        }))
                                                                    }
                                                                />
                                                            </View>
                                                        ) : (
                                                            <Text style={[styles.helper, { flex: 1 }]}>Closed all day (pre-order only for future open days)</Text>
                                                        )}
                                                    </View>
                                                );
                                            })}
                                        </View>
                                    </View>

                                    <View style={styles.panelCard}>
                                        <View style={styles.panelHeader}>
                                            <Text style={[styles.panelTitle, { fontSize: 17 }]}>Custom &amp; holiday hours (exceptional dates)</Text>
                                            <Text style={styles.panelDescription}>Select a date and override the default hours for public holidays, special closures, or extended hours.</Text>
                                        </View>
                                        <View style={{ gap: 12 }}>
                                            <View style={{ flexDirection: compact ? 'column' : 'row', gap: 12, alignItems: compact ? 'stretch' : 'flex-end' }}>
                                                <FormField
                                                    style={{ flex: 1 }}
                                                    label="Date (YYYY-MM-DD)"
                                                    value={customHourDate}
                                                    placeholder="2026-12-25"
                                                    onChangeText={setCustomHourDate}
                                                />
                                                {Platform.OS !== 'web' && (
                                                    <Button mode="outlined" icon="calendar" onPress={() => setShowCustomDatePicker((prev) => !prev)}>
                                                        {showCustomDatePicker ? 'Hide calendar' : 'Pick date'}
                                                    </Button>
                                                )}
                                                <Button
                                                    mode="outlined"
                                                    onPress={() => {
                                                        const tomorrow = new Date(Date.now() + 86400000);
                                                        setCustomHourDate(getStoreDateContext(tomorrow).dateStr);
                                                    }}
                                                >
                                                    Tomorrow
                                                </Button>
                                            </View>

                                            {Platform.OS !== 'web' && showCustomDatePicker && (
                                                <DateTimePicker
                                                    value={isValidDateString(customHourDate) ? new Date(`${customHourDate}T12:00:00`) : new Date()}
                                                    mode="date"
                                                    display={Platform.OS === 'ios' ? 'inline' : 'default'}
                                                    onChange={handleCustomDatePickerChange}
                                                />
                                            )}

                                            <View style={styles.switchRow}>
                                                <Text style={styles.label}>Closed all day on this date</Text>
                                                <Switch value={customHourClosed} onValueChange={setCustomHourClosed} />
                                            </View>

                                            {!customHourClosed && (
                                                <View style={{ flexDirection: 'row', gap: 12 }}>
                                                    <FormField
                                                        style={{ flex: 1 }}
                                                        label="Open (HH:mm)"
                                                        value={customHourOpen}
                                                        placeholder="12:00"
                                                        onChangeText={setCustomHourOpen}
                                                    />
                                                    <FormField
                                                        style={{ flex: 1 }}
                                                        label="Close (HH:mm)"
                                                        value={customHourClose}
                                                        placeholder="16:00"
                                                        onChangeText={setCustomHourClose}
                                                    />
                                                </View>
                                            )}

                                            <Button mode="outlined" icon="plus" onPress={addOrUpdateCustomStoreHoursDate} style={{ alignSelf: 'flex-start' }}>
                                                Add / Update custom date
                                            </Button>

                                            {getCustomStoreHoursOverrides(storeHours).length > 0 && (
                                                <View style={{ gap: 8, marginTop: 4 }}>
                                                    {getCustomStoreHoursOverrides(storeHours).map(({ date, hours }) => (
                                                        <View
                                                            key={date}
                                                            style={{
                                                                flexDirection: 'row',
                                                                alignItems: 'center',
                                                                justifyContent: 'space-between',
                                                                padding: 12,
                                                                borderRadius: t.radius.control,
                                                                borderWidth: 1,
                                                                borderColor: t.color.border,
                                                                backgroundColor: t.color.surface,
                                                                gap: 12,
                                                            }}
                                                        >
                                                            <View style={{ flex: 1 }}>
                                                                <Text style={[styles.label, { fontSize: 14 }]}>{date}</Text>
                                                                <Text style={{ color: hours ? t.color.primary : t.color.danger, fontSize: 13, fontWeight: '600' }}>
                                                                    {hours ? `${formatStoreHoursTime(hours.open)} – ${formatStoreHoursTime(hours.close)}` : 'Closed all day'}
                                                                </Text>
                                                            </View>
                                                            <View style={{ flexDirection: 'row', gap: 8 }}>
                                                                <Button
                                                                    mode="outlined"
                                                                    onPress={() => {
                                                                        setCustomHourDate(date);
                                                                        setCustomHourClosed(!hours);
                                                                        if (hours) {
                                                                            setCustomHourOpen(hours.open);
                                                                            setCustomHourClose(hours.close);
                                                                        }
                                                                    }}
                                                                >
                                                                    Edit
                                                                </Button>
                                                                <Button
                                                                    mode="outlined"
                                                                    textColor={t.color.danger}
                                                                    style={{ backgroundColor: t.color.dangerTint }}
                                                                    onPress={() => removeCustomStoreHoursDate(date)}
                                                                >
                                                                    Remove
                                                                </Button>
                                                            </View>
                                                        </View>
                                                    ))}
                                                </View>
                                            )}
                                        </View>
                                    </View>
                                </View>
                            )}

                            {(activeDialog === 'printer' || activeDialog === 'savedPrinters' || activeDialog === 'routing' || activeDialog === 'receipts') && (
                                <>
                                    {activeDialog === 'savedPrinters' && renderSavedPrinters(false)}
                                    {activeDialog === 'printer' && <><View style={{ flexDirection: windowWidth >= 1000 ? 'row' : 'column', gap: 20, alignItems: 'flex-start' }}><View style={{ flex: windowWidth >= 1000 ? 1 : undefined, width: windowWidth >= 1000 ? undefined : '100%', minWidth: 0 }}><View style={styles.panelCard}>
                                        <View style={styles.panelHeader}>
                                            <Text style={[styles.panelTitle, { fontSize: 18 }]}>{editingManualPrinterTarget ? 'Edit saved printer' : 'Printer connection'}</Text>
                                            <Text style={styles.panelDescription}>Add a network, built-in Sunmi, or simulator printer.</Text>
                                        </View><View style={styles.switchRow}>
                                        <Text style={styles.label}>Enable Epson printer</Text>
                                        <Switch value={printerEnabled} onValueChange={setPrinterEnabled} />
                                    </View>
                                        <View style={styles.buttonGroup}>
                                            <SettingsChoice
                                                selected={manualPrinterDriver === 'rawTcp'}
                                                onPress={() => setManualPrinterDriver('rawTcp')}
                                                style={styles.flexButton}
                                            >
                                                TCP / IP
                                            </SettingsChoice>
                                            <SettingsChoice
                                                selected={manualPrinterDriver === 'simulator'}
                                                onPress={() => setManualPrinterDriver('simulator')}
                                                style={styles.flexButton}
                                            >
                                                Simulator
                                            </SettingsChoice>
                                        </View>
                                        {Platform.OS === 'android' && (
                                            <SettingsChoice selected={manualPrinterDriver === 'sunmi'} onPress={() => setManualPrinterDriver('sunmi')}>Sunmi built-in</SettingsChoice>
                                        )}
                                        {manualPrinterDriver === 'sunmi' ? (
                                            <>
                                                <FormField mode="outlined" label="Printer name (optional)" value={manualPrinterName} onChangeText={setManualPrinterName} placeholder="Sunmi built-in" style={styles.input} />
                                                <Text style={styles.helper}>Uses this Sunmi device’s built-in printer. No IP address or port is needed.</Text>
                                            </>
                                        ) : manualPrinterDriver === 'rawTcp' ? (
                                            <>
                                                <FormField
                                                    mode="outlined"
                                                    label="Printer IP address"
                                                    value={manualPrinterIp}
                                                    onChangeText={setManualPrinterIp}
                                                    autoCapitalize="none"
                                                    autoCorrect={false}
                                                    keyboardType="decimal-pad"
                                                    placeholder="192.168.1.50"
                                                    style={styles.input}
                                                />
                                                <FormField
                                                    mode="outlined"
                                                    label="Port"
                                                    value={manualPrinterPortText}
                                                    onChangeText={setManualPrinterPortText}
                                                    keyboardType="number-pad"
                                                    placeholder={String(DEFAULT_MANUAL_PRINTER_PORT)}
                                                    style={styles.input}
                                                />
                                                <FormField
                                                    mode="outlined"
                                                    label="Printer name (optional)"
                                                    value={manualPrinterName}
                                                    onChangeText={setManualPrinterName}
                                                    autoCapitalize="words"
                                                    style={styles.input}
                                                />
                                                <Text style={styles.helper}>Use this when discovery misses a network printer. Port defaults to 9100, which is the usual raw TCP printer port.</Text>
                                            </>
                                        ) : (
                                            <>
                                                <FormField
                                                    mode="outlined"
                                                    label="Simulator name"
                                                    value={manualPrinterName}
                                                    onChangeText={setManualPrinterName}
                                                    autoCapitalize="words"
                                                    placeholder={DEFAULT_SIMULATOR_PRINTER_NAME}
                                                    style={styles.input}
                                                />
                                                <Text style={styles.helper}>Virtual printers open the receipt in the in-app simulator instead of sending it to physical hardware.</Text>
                                            </>
                                        )}


                                    <View style={[styles.buttonGroup, { flexWrap: 'wrap', gap: 8 }]}>
                                        <Button mode="outlined" contentStyle={{ minHeight: 44 }} labelStyle={{ fontSize: 13 }} onPress={() => void handleStartDiscovery()} disabled={isDiscovering}>
                                            {isDiscovering ? 'Discovering…' : 'Discover printers'}
                                        </Button>
                                        {isDiscovering && <Button mode="text" onPress={stop}>Stop discovery</Button>}
                                        <Button mode="contained" contentStyle={{ minHeight: 44 }} labelStyle={{ fontSize: 13 }} onPress={handleManualPrinterAdd}>
                                            {editingManualPrinterTarget ? 'Update printer' : 'Add printer'}
                                        </Button>
                                        {editingManualPrinterTarget && <Button mode="text" onPress={resetManualPrinterForm}>Cancel edit</Button>}
                                    </View>
                                    </View>

                                    {printers.length > 0 && (
                                        <View style={styles.panelCard}>
                                            <View style={styles.panelHeader}>
                                                <Text style={styles.panelTitle}>Discovered printers</Text>
                                                <Text style={styles.panelDescription}>Printers found on the network that can be added or used to update saved devices.</Text>
                                            </View>
                                            {discoveredPrinterMatches.map(({ printer: p, matchedSaved, isSelected, needsReplacement }) => (
                                                <View key={p.target} style={styles.printerCard}>
                                                    <View style={styles.printerDetails}>
                                                        <Text style={styles.printerName}>{p.deviceName}</Text>
                                                        <Text style={styles.printerMeta}>
                                                            {p.ipAddress || p.macAddress || p.bdAddress || p.target}
                                                        </Text>
                                                        {matchedSaved ? (
                                                            <Text style={styles.helper}>
                                                                {needsReplacement
                                                                    ? `Matches saved printer. Old address: ${matchedSaved.ipAddress || matchedSaved.target}`
                                                                    : 'Already saved'}
                                                            </Text>
                                                        ) : (
                                                            <Text style={styles.helper}>New printer</Text>
                                                        )}
                                                    </View>
                                                    <View style={styles.printerActions}>
                                                        <SettingsChoice
                                                            selected={matchedSaved ? isSelected : true}
                                                            onPress={() => void addDiscoveredPrinter(p, { replaceExisting: needsReplacement })}
                                                        >
                                                            {needsReplacement ? 'Replace saved' : matchedSaved ? (isSelected ? 'Saved' : 'Update saved') : 'Add'}
                                                        </SettingsChoice>
                                                    </View>
                                                </View>
                                            ))}
                                        </View>
                                    )}

                                    </View>{renderSavedPrinters(windowWidth >= 1000)}</View></>}

                                    {activeDialog === 'routing' && (<View style={{ gap: 16 }}>
                                        <View style={{ backgroundColor: t.color.primaryTint, padding: 16, borderWidth: 1, borderColor: t.color.border, borderRadius: 12 }}>
                                            <Text style={{ color: t.color.text, fontSize: 13, lineHeight: 20 }}>Route each kitchen section independently. Combine groups items; Separate prints individual tickets. Default is the fallback.</Text>
                                        </View>
                                        {printerSectionAssignments.map((assignment, index) => {
                                            const assignmentPrinter = printerSaved.find((printer) => printer.target === assignment.printerTarget) || null;
                                            return (
                                                <View key={assignment.id}>
                                                    <View style={styles.assignmentCard}>
                                                        <View style={styles.assignmentHeader}>
                                                            <Text style={styles.assignmentTitle}>
                                                                {assignment.isDefault ? 'Default route' : assignment.sectionName || `Section rule ${index + 1}`}
                                                            </Text>
                                                            <Text style={styles.assignmentSummary}>
                                                                {assignmentPrinter?.deviceName || 'No printer selected'}
                                                            </Text>
                                                        </View>
                                                        {!assignment.isDefault && <Button mode="outlined" style={{ alignSelf: 'flex-start' }} onPress={() => setSelection({ title: 'Select section', value: assignment.sectionName || '', options: PRINT_SECTION_OPTIONS.map((section) => ({ value: section, label: section })), onSelect: (value) => updatePrinterAssignmentSection(assignment.id, value) })}>{assignment.sectionName || 'Select section'}</Button>}
                                                        <Text style={styles.label}>Printer</Text>
                                                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                                                          {printerSaved.map(printer => <SettingsChoice key={printer.target} selected={assignment.printerTarget === printer.target} onPress={() => updatePrinterAssignmentTarget(assignment.id, printer.target)}>{printer.deviceName}</SettingsChoice>)}
                                                          <SettingsChoice selected={!assignment.printerTarget} onPress={() => updatePrinterAssignmentTarget(assignment.id, null)}>No printer (skip)</SettingsChoice>
                                                        </View>
                                                        
                                                        <Text style={[styles.label, styles.assignmentSubLabel]}>Print mode</Text>
                                                        <View style={styles.buttonGroup}>
                                                            <SettingsChoice
                                                                selected={(assignment.printMode || 'combine') === 'combine'}
                                                                onPress={() => updatePrinterAssignmentPrintMode(assignment.id, 'combine')}
                                                                style={{ alignSelf: 'flex-start' }}
                                                            >
                                                                Combine
                                                            </SettingsChoice>
                                                            <SettingsChoice
                                                                selected={assignment.printMode === 'separate'}
                                                                onPress={() => updatePrinterAssignmentPrintMode(assignment.id, 'separate')}
                                                                style={{ alignSelf: 'flex-start' }}
                                                            >
                                                                Separate
                                                            </SettingsChoice>
                                                        </View>
                                                        <Text style={[styles.label, styles.assignmentSubLabel]}>Template</Text>
                                                        <View style={styles.buttonGroup}>
                                                            <SettingsChoice
                                                                selected={(assignment.template || 'kitchen') === 'kitchen'}
                                                                onPress={() => updatePrinterAssignmentTemplate(assignment.id, 'kitchen')}
                                                                style={{ alignSelf: 'flex-start' }}
                                                            >
                                                                Kitchen
                                                            </SettingsChoice>
                                                            <SettingsChoice
                                                                selected={assignment.template === 'customer-copy'}
                                                                onPress={() => updatePrinterAssignmentTemplate(assignment.id, 'customer-copy')}
                                                                style={{ alignSelf: 'flex-start' }}
                                                            >
                                                                Customer Copy
                                                            </SettingsChoice>
                                                        </View>
                                                        
                                                        <View style={styles.buttonGroup}>
                                                            <FormField
                                                                mode="outlined"
                                                                label="Enabled from"
                                                                value={assignment.enabledFromTime || ''}
                                                                onChangeText={(value) => updatePrinterAssignmentTimeWindow(assignment.id, 'enabledFromTime', value)}
                                                                placeholder="17:00"
                                                                style={[styles.input, { flex: 1 }]}
                                                            />
                                                            <FormField
                                                                mode="outlined"
                                                                label="Enabled to"
                                                                value={assignment.enabledToTime || ''}
                                                                onChangeText={(value) => updatePrinterAssignmentTimeWindow(assignment.id, 'enabledToTime', value)}
                                                                placeholder="20:00"
                                                                style={[styles.input, { flex: 1 }]}
                                                            />
                                                        </View>
                                                        <Text style={styles.helper}>Leave both blank to always print. Use 24-hour time like 17:00 to 20:00.</Text>
                                                        {!assignment.isDefault && (
                                                            <Button mode="outlined" textColor={t.color.danger} style={{ alignSelf: 'flex-start', backgroundColor: t.color.dangerTint, marginTop: 16 }} onPress={() => removePrinterSectionAssignment(assignment.id)}>
                                                                Remove section rule
                                                            </Button>
                                                        )}
                                                    </View>
                                                    
                                                </View>
                                            );
                                        })}
                                        <Button mode="contained-tonal" onPress={addPrinterSectionAssignment} style={styles.previewButton}>
                                            Add section printer
                                        </Button>
                                    </View>)}

                                    {activeDialog === 'receipts' && (<View style={[styles.panelCard, { maxWidth: 940 }]}>
                                        <View style={styles.panelHeader}>
                                            <Text style={styles.panelTitle}>Print behavior</Text>
                                            <Text style={styles.panelDescription}>Control auto print timing, paper width, image quality, and test output.</Text>
                                        </View>
                                        <View style={styles.switchRow}>
                                            <Text style={styles.label}>Auto print new orders</Text>
                                            <Switch value={printerAutoPrint} onValueChange={setPrinterAutoPrint} disabled={!hasPrinterCapability} />
                                        </View>

                                        <View style={styles.switchRow}>
                                            <Text style={styles.label}>Handle in-store printing on this POS</Text>
                                            <Switch value={instoreOrderAutoPrintEnabled} onValueChange={setInstoreOrderAutoPrintEnabled} />
                                        </View>
                                        <Text style={styles.helper}>Turn off on a busy order-taking POS to let a printer-configured POS claim and print in-store orders. Other order channels keep their normal routing.</Text>

                                        <FormField
                                            mode="outlined"
                                            label="Auto-print delay (seconds)"
                                            value={printerDelayPrintSecText}
                                            onChangeText={setPrinterDelayPrintSecText}
                                            keyboardType="number-pad"
                                            style={styles.input}
                                            disabled={!hasPrinterCapability || !printerAutoPrint}
                                        />
                                        <Text style={styles.helper}>Wait before printing a new order (0 to 120). Set 0 for no scheduled delay.</Text>

                                        <FormField
                                            mode="outlined"
                                            label="Auto-print claim delay on this POS (seconds)"
                                            value={printerClaimDelaySecText}
                                            onChangeText={setPrinterClaimDelaySecText}
                                            keyboardType="number-pad"
                                            style={styles.input}
                                            disabled={!hasPrinterCapability || !printerAutoPrint}
                                        />
                                        <Text style={styles.helper}>Set 0 on the primary printing tablet and 1 or more on staff tablets to give the primary a head start. If the order remains unclaimed, this POS can print it. Range: 0 to 120 seconds.</Text>

                                        <View style={styles.separator} />
                                        <Text style={styles.label}>In-store customer receipt</Text>
                                        <Text style={styles.helper}>Print one combined customer receipt first for new paid in-store Cash, Card, or SmartPay orders only.</Text>
                                        <View style={styles.switchRow}>
                                            <Text style={styles.label}>Enable automatic receipt</Text>
                                            <Switch value={instoreCustomerReceiptAutoPrintEnabled} onValueChange={setInstoreCustomerReceiptAutoPrintEnabled} disabled={!hasPrinterCapability} />
                                        </View>
                                        <Text style={[styles.label, styles.assignmentSubLabel]}>Receipt printer</Text>
                                        <View style={styles.buttonGroup}>
                                            {printerSaved.map((printer) => (
                                                <SettingsChoice key={printer.target} selected={instoreCustomerReceiptPrinterTarget === printer.target} onPress={() => setInstoreCustomerReceiptPrinterTarget(printer.target)} style={styles.flexButton} disabled={!hasPrinterCapability}>
                                                    {printer.deviceName}
                                                </SettingsChoice>
                                            ))}
                                        </View>
                                        {printerSaved.length === 0 ? <Text style={styles.helper}>Add a saved printer before enabling automatic customer receipts.</Text> : null}
                                        <View style={styles.buttonGroup}>
                                            <FormField mode="outlined" label="From" value={instoreCustomerReceiptEnabledFromTime} onChangeText={setInstoreCustomerReceiptEnabledFromTime} placeholder="17:00" style={[styles.input, styles.flexButton]} disabled={!instoreCustomerReceiptAutoPrintEnabled} />
                                            <FormField mode="outlined" label="To" value={instoreCustomerReceiptEnabledToTime} onChangeText={setInstoreCustomerReceiptEnabledToTime} placeholder="20:00" style={[styles.input, styles.flexButton]} disabled={!instoreCustomerReceiptAutoPrintEnabled} />
                                        </View>
                                        <Text style={styles.helper}>Leave both blank to always print. Uses 24-hour time and supports overnight windows.</Text>

                                        <View style={styles.separator} />

                                        <Text style={styles.label}>In-store instant ticket</Text>
                                        <Text style={styles.helper}>Print a compact, text-only ticket for eligible paid in-store orders. A physical printer is required.</Text>
                                        <View style={styles.switchRow}>
                                            <Text style={styles.label}>Enable instant ticket</Text>
                                            <Switch value={instoreInstantTicketEnabled} onValueChange={setInstoreInstantTicketEnabled} disabled={!hasInstantTicketPrinterCapability} />
                                        </View>
                                        <Text style={[styles.label, styles.assignmentSubLabel]}>Ticket printer</Text>
                                        <View style={styles.buttonGroup}>
                                            {savedPhysicalPrinters.map((printer) => (
                                                <SettingsChoice key={printer.target} selected={instoreInstantTicketPrinterTarget === printer.target} onPress={() => setInstoreInstantTicketPrinterTarget(printer.target)} style={styles.flexButton} disabled={!hasInstantTicketPrinterCapability}>
                                                    {printer.deviceName}
                                                </SettingsChoice>
                                            ))}
                                        </View>
                                        {savedPhysicalPrinters.length === 0 ? <Text style={styles.helper}>Add and enable a physical saved printer before enabling instant tickets.</Text> : null}
                                        <View style={styles.buttonGroup}>
                                            <FormField mode="outlined" label="From" value={instoreInstantTicketEnabledFromTime} onChangeText={setInstoreInstantTicketEnabledFromTime} placeholder="17:00" style={[styles.input, styles.flexButton]} disabled={!instoreInstantTicketEnabled || !hasInstantTicketPrinterCapability} />
                                            <FormField mode="outlined" label="To" value={instoreInstantTicketEnabledToTime} onChangeText={setInstoreInstantTicketEnabledToTime} placeholder="20:00" style={[styles.input, styles.flexButton]} disabled={!instoreInstantTicketEnabled || !hasInstantTicketPrinterCapability} />
                                        </View>
                                        <Text style={styles.helper}>Leave both blank to always print. Uses 24-hour time and supports overnight windows.</Text>

                                        <View style={styles.separator} />

                                        <Text style={styles.label}>Paper & quality</Text>
                                        <View style={styles.buttonGroup}>
                                            <SettingsChoice
                                                selected={printerPaperWidth === '80mm'}
                                                onPress={() => setPrinterPaperWidth('80mm')}
                                                style={styles.flexButton}
                                            >
                                                80mm
                                            </SettingsChoice>
                                            <SettingsChoice
                                                selected={printerPaperWidth === '58mm'}
                                                onPress={() => setPrinterPaperWidth('58mm')}
                                                style={styles.flexButton}
                                            >
                                                58mm
                                            </SettingsChoice>
                                        </View>
                                        <Text style={styles.helper}>Choose your paper width. 80mm is standard.</Text>

                                        <Text style={[styles.label, { marginTop: 12 }]}>Kitchen receipt mode</Text>
                                        <View style={styles.buttonGroup}>
                                            <SettingsChoice selected={printerReceiptMode === 'text'} onPress={() => setPrinterReceiptMode('text')} style={styles.flexButton}>Text</SettingsChoice>
                                            <SettingsChoice selected={printerReceiptMode === 'image'} onPress={() => setPrinterReceiptMode('image')} style={styles.flexButton}>Image</SettingsChoice>
                                        </View>
                                        <Text style={styles.helper}>Text printing is faster; Image preserves the current captured receipt layout.</Text>

                                        <View style={[styles.switchRow, { marginTop: 12 }]}>
                                            <Text style={styles.label}>High quality capture (2x DPI)</Text>
                                            <Switch value={printerHighQuality} onValueChange={setPrinterHighQuality} />
                                        </View>
                                        <Text style={styles.helper}>
                                            Improves sharpness on higher-end thermal printers by capturing at 2x resolution.
                                        </Text>

                                        {JOURNAL_LOGS_ENABLED ? (
                                            <>
                                                <Button
                                                    mode="outlined"
                                                    icon="text-box-search-outline"
                                                    onPress={() => setActiveDialog('journal')}
                                                    style={styles.previewButton}
                                                >
                                                    View journal
                                                </Button>
                                                <Text style={styles.helper}>{recentJournalLabel}</Text>
                                            </>
                                        ) : null}
                                    </View>)}
                                </>
                            )}

                            {activeDialog === 'cashDrawer' && (
                                <View style={{ gap: 14 }}>
                                    <View style={styles.switchRow}>
                                        <Text style={styles.label}>Enable cash drawer</Text>
                                        <Switch
                                            value={cashDrawerEnabled}
                                            onValueChange={(next) => {
                                                setCashDrawerEnabled(next);
                                                if (next && !cashDrawerPrinterTarget && savedPhysicalPrinters.length > 0) {
                                                    setCashDrawerPrinterTarget(savedPhysicalPrinters[0].target);
                                                }
                                            }}
                                        />
                                    </View>
                                    <Text style={styles.helper}>
                                        Supports both Sunmi built-in RJ11 cash drawer ports and RJ11 cash boxes plugged into a receipt printer (DK port). Make sure the physical key on the cash box is in the vertical/unlocked position.
                                    </Text>

                                    <View style={styles.separator} />

                                    <Text style={styles.label}>Cash drawer connection</Text>
                                    <View style={styles.buttonGroup}>
                                        {savedPhysicalPrinters.map((printer) => (
                                            <SettingsChoice
                                                key={printer.target}
                                                selected={cashDrawerPrinterTarget === printer.target}
                                                onPress={() => {
                                                    setCashDrawerPrinterTarget(printer.target);
                                                    if (!cashDrawerEnabled) setCashDrawerEnabled(true);
                                                }}
                                                style={styles.flexButton}
                                            >
                                                {printer.driver === 'sunmi'
                                                    ? `${printer.deviceName} (Sunmi RJ11)`
                                                    : `${printer.deviceName} (Printer RJ11)`}
                                            </SettingsChoice>
                                        ))}
                                    </View>
                                    {Platform.OS === 'android' && !savedPhysicalPrinters.some((printer) => printer.driver === 'sunmi') ? (
                                        <Button
                                            mode="outlined"
                                            icon="plus"
                                            style={{ alignSelf: 'flex-start' }}
                                            onPress={() => {
                                                const sunmi = createSunmiSavedPrinter();
                                                setPrinterSaved((prev) => [sunmi, ...prev]);
                                                setCashDrawerPrinterTarget(sunmi.target);
                                                setCashDrawerEnabled(true);
                                            }}
                                        >
                                            Add Sunmi built-in terminal
                                        </Button>
                                    ) : null}
                                    {savedPhysicalPrinters.length === 0 ? (
                                        <Text style={styles.helper}>
                                            No physical printers saved yet. Add your Sunmi terminal or LAN/Bluetooth receipt printer under Connections first.
                                        </Text>
                                    ) : null}

                                    <View style={styles.separator} />

                                    <Text style={styles.label}>RJ11 pulse pin</Text>
                                    <View style={styles.buttonGroup}>
                                        <SettingsChoice
                                            selected={cashDrawerPin === 'pin2'}
                                            onPress={() => setCashDrawerPin('pin2')}
                                            style={styles.flexButton}
                                        >
                                            Pin 2 (Standard)
                                        </SettingsChoice>
                                        <SettingsChoice
                                            selected={cashDrawerPin === 'pin5'}
                                            onPress={() => setCashDrawerPin('pin5')}
                                            style={styles.flexButton}
                                        >
                                            Pin 5
                                        </SettingsChoice>
                                        <SettingsChoice
                                            selected={cashDrawerPin === 'both'}
                                            onPress={() => setCashDrawerPin('both')}
                                            style={styles.flexButton}
                                        >
                                            Both pins
                                        </SettingsChoice>
                                    </View>
                                    <Text style={styles.helper}>
                                        Most RJ11 cash boxes use Pin 2. If your printer clicks or doesn’t open the drawer on Pin 2, try Pin 5 or Both pins. Sunmi terminals automatically trigger their dedicated cash drawer port.
                                    </Text>

                                    <View style={styles.separator} />

                                    <View style={styles.switchRow}>
                                        <Text style={styles.label}>Auto-open on Cash payment</Text>
                                        <Switch
                                            value={cashDrawerAutoOpenOnCash}
                                            onValueChange={setCashDrawerAutoOpenOnCash}
                                            disabled={!cashDrawerEnabled}
                                        />
                                    </View>
                                    <Text style={styles.helper}>
                                        Automatically opens the drawer when completing a Cash sale on POS or marking an order paid by Cash.
                                    </Text>

                                    <Button
                                        mode="contained-tonal"
                                        icon="cash-register"
                                        loading={testingCashDrawer}
                                        disabled={testingCashDrawer || !selectedCashDrawerPrinter}
                                        style={styles.previewButton}
                                        onPress={async () => {
                                            if (!selectedCashDrawerPrinter) return;
                                            setTestingCashDrawer(true);
                                            try {
                                                await escposOpenCashDrawer(selectedCashDrawerPrinter, cashDrawerPin);
                                                Alert.alert(
                                                    'Signal sent',
                                                    `Sent cash drawer open pulse to ${selectedCashDrawerPrinter.deviceName}.`
                                                );
                                            } catch (error) {
                                                Alert.alert('Cash drawer failed', formatPrinterError(error));
                                            } finally {
                                                setTestingCashDrawer(false);
                                            }
                                        }}
                                    >
                                        Test Open Cash Drawer
                                    </Button>
                                </View>
                            )}

                            {activeDialog === 'journal' && JOURNAL_LOGS_ENABLED && (
                                <PrintJournalList entries={journalEntries} onClear={handleClearJournal} />
                            )}
                    </View>
                    <SelectionSheet selection={selection} onDismiss={() => setSelection(null)} />
                </SettingsEditor>
            </ScrollView>
            <View style={{ paddingHorizontal: compact ? 12 : 16, paddingVertical: 18, backgroundColor: t.color.background }}>
                <Button
                    mode="contained"
                    loading={saving}
                    disabled={saving}
                    onPress={handleSave}
                    style={styles.saveButton}
                    contentStyle={styles.saveButtonContent}
                >
                    Save settings
                </Button></View>
        </View>
    );
}

const styles = StyleSheet.create({
    screen: {
        flex: 1,
        backgroundColor: t.color.background,
    },
    settingsHeader: {
        backgroundColor: BRAND_COLORS.header,
    },
    settingsHeaderTitle: {
        color: t.color.surface,
        fontWeight: '700',
    },
    sectionGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 20 },
    container: {
        padding: 16,
        backgroundColor: t.color.background,
        flexGrow: 1,
    },
    modalScreen: {
        flex: 1,
        backgroundColor: t.color.background,
    },
    modalHeader: {
        backgroundColor: BRAND_COLORS.header,
    },
    modalHeaderTitle: {
        color: t.color.surface,
        fontSize: 20,
        fontWeight: '700',
    },
    modalContent: {
        padding: 28,
    },
    modalFooter: {
        marginTop: 28,
        paddingHorizontal: 0,
        paddingVertical: 14,
        backgroundColor: t.color.background,
        flexDirection: 'row', justifyContent: 'flex-end', gap: 12,
    },
    label: {
        fontSize: 14,
        fontWeight: '600',
    },
    helper: {
        marginTop: 6,
        fontSize: 14,
        color: t.color.muted,
    },
    input: {
        marginTop: 4,
    },
    switchRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 10,
    },
    printerRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingVertical: 6,
    },
    printerCard: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 10,
        paddingVertical: 10,
        paddingHorizontal: 12,
        borderRadius: t.radius.card,
        backgroundColor: t.color.surface,
        borderWidth: 1,
        borderColor: '#ececec',
        marginTop: 8,
    },
    printerDetails: {
        flex: 1,
    },
    printerActions: {
        alignItems: 'flex-end',
        gap: 6,
    },
    savedPrinterCard: {
        flexDirection: 'column',
        alignItems: 'stretch',
        paddingVertical: 14,
    },
    selectedPrinterCard: {
        borderColor: t.color.primary,
        backgroundColor: t.color.primaryTint,
    },
    savedPrinterActions: {
        flexDirection: 'row',
        gap: 8,
        flexWrap: 'wrap',
        justifyContent: 'flex-end',
        alignItems: 'center',
    },
    printerHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        marginBottom: 4,
    },
    printerBadge: {
        borderRadius: 999,
        paddingHorizontal: 8,
        paddingVertical: 4,
    },
    printerBadgeDefault: {
        backgroundColor: t.color.primaryTint,
    },
    printerBadgeSaved: {
        backgroundColor: t.color.border,
    },
    printerBadgeText: {
        fontSize: 14,
        fontWeight: '700',
        color: t.color.text,
    },
    panelCard: {
        marginTop: 0,
        padding: 20,
        gap: 16,
        borderRadius: 16,
        backgroundColor: t.color.surface,
        borderWidth: 1,
        borderColor: t.color.border,
    },
    panelHeader: {
        marginBottom: 10,
        gap: 4,
    },
    panelTitle: {
        fontSize: 16,
        fontWeight: '700',
        color: t.color.text,
    },
    panelDescription: {
        fontSize: 14,
        color: '#526175',
        lineHeight: 18,
    },
    assignmentCard: {
        padding: 20,
        borderRadius: t.radius.card,
        backgroundColor: t.color.surface,
        borderWidth: 1,
        borderColor: t.color.border,
    },
    assignmentHeader: {
        gap: 2,
        marginBottom: 8,
    },
    assignmentTitle: {
        fontSize: 18,
        fontWeight: '700',
        color: t.color.text,
    },
    assignmentSummary: {
        fontSize: 14,
        color: t.color.muted,
    },
    assignmentDivider: {
        height: 1,
        backgroundColor: '#e8edf3',
        marginTop: 12,
        marginBottom: 2,
    },
    ruleDivider: {
        height: 1,
        backgroundColor: '#cfd8e3',
        marginVertical: 12,
    },
    assignmentSwitchRow: {
        marginTop: 12,
        marginBottom: 0,
    },
    assignmentSubLabel: {
        marginTop: 12,
        marginBottom: 8,
    },
    printerName: {
        fontSize: 14,
        fontWeight: '700',
    },
    printerMeta: {
        fontSize: 14,
        color: t.color.muted,
    },
    selectButton: {
        marginTop: 4,
    },
    previewButton: {
        marginTop: 12,
    },
    saveButton: {
        marginTop: 8, alignSelf: 'flex-end',
    },
    saveButtonContent: {
        paddingVertical: 10,
    },
    footer: {
        marginTop: 12,
        fontSize: 14,
        color: t.color.muted,
        textAlign: 'center',
    },
    separator: {
        height: 1,
        backgroundColor: '#dbe4f0',
        marginVertical: 16,
    },
    buttonGroup: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
        marginTop: 8,
    },
    flexButton: {
        flexGrow: 0,
    },
    group: {
        marginTop: 12,
    },
    logsHeaderRow: {
        gap: 8,
        marginBottom: 12,
    },
    logsEmptyState: {
        marginTop: 8,
        padding: 16,
        borderRadius: t.radius.card,
        backgroundColor: t.color.surface,
        borderWidth: 1,
        borderColor: '#ececec',
    },
    logCard: {
        marginTop: 10,
        padding: 12,
        borderRadius: t.radius.card,
        backgroundColor: t.color.surface,
        borderWidth: 1,
        borderColor: '#ececec',
        gap: 6,
    },
    logCardHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    logLevelBadge: {
        borderRadius: 999,
        paddingHorizontal: 8,
        paddingVertical: 4,
        alignSelf: 'flex-start',
    },
    logLevelBadgeinfo: {
        backgroundColor: t.color.primaryTint,
    },
    logLevelBadgedecision: {
        backgroundColor: '#ede9fe',
    },
    logLevelBadgesuccess: {
        backgroundColor: t.color.successTint,
    },
    logLevelBadgeerror: {
        backgroundColor: '#fee2e2',
    },
    logLevelBadgeText: {
        fontSize: 14,
        fontWeight: '700',
        color: t.color.text,
    },
    logTimestamp: {
        flex: 1,
        textAlign: 'right',
        fontSize: 14,
        color: t.color.muted,
    },
    logScope: {
        fontSize: 14,
        fontWeight: '700',
        color: t.color.muted,
        textTransform: 'uppercase',
    },
    logMessage: {
        fontSize: 14,
        fontWeight: '600',
        color: t.color.text,
    },
    logMeta: {
        fontSize: 14,
        color: t.color.muted,
    },
    logDetails: {
        fontSize: 14,
        color: t.color.text,
    },
    segmentedButtons: {
        flexDirection: 'row',
        gap: 8,
        marginTop: 8,
    },
    segmentedButton: {
        flex: 1,
    },
    chipRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
        marginTop: 8,
        marginBottom: 8,
    },
});
