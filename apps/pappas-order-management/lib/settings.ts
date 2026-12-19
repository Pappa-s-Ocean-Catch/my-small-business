import { DEFAULT_MARKETPLACE_SOUND_SETTINGS, normalizeMarketplaceSoundSettings, type MarketplaceSoundSettings } from './order-sound-settings';
import AsyncStorage from '@react-native-async-storage/async-storage';

import {
    DEFAULT_MARKETPLACE_SYNC_INTERVAL_SEC,
    normalizeMarketplaceSyncIntervalSec,
} from '@/lib/marketplace-sync-interval';
import { normalizeMarketplaceSyncWindow } from '@/lib/marketplace-sync-window';
import {
    DEFAULT_MARKETPLACE_AUTO_SYNC_SETTINGS,
    normalizeMarketplaceAutoSyncSettings,
    type MarketplaceAutoSyncSettings,
    type MarketplaceFetchMode,
} from './marketplace-auto-sync-settings';
import { SOUND_OPTIONS, type SoundId } from './sounds';
import {
    createSimulatorSavedPrinter,
    isSimulatorPrinterTarget,
    type SavedPrinter,
} from './escpos-printer';
import { normalizeDiagnosticSettings } from './settings-diagnostics';
import { normalizeInstoreCustomerReceiptSettings } from './instore-customer-receipt';
import { normalizeInstoreInstantTicketSettings } from './instore-instant-ticket';
import {
    DEFAULT_CASH_DRAWER_SETTINGS,
    normalizeCashDrawerSettings,
    type CashDrawerPin,
    type CashDrawerSettings,
} from './cash-drawer';
import { normalizePrinterReceiptMode, type PrinterReceiptMode } from './receipt-print-mode';

function isSavedPrinter(value: unknown): value is SavedPrinter {
    const v = value as any;
    return !!v && typeof v === 'object' && typeof v.target === 'string' && typeof v.deviceName === 'string';
}

export type PrinterSectionAssignment = {
    id: string;
    sectionName: string;
    printerTarget: string | null;
    printMode?: 'combine' | 'separate';
    template?: 'kitchen' | 'customer-copy';
    enabledFromTime?: string | null;
    enabledToTime?: string | null;
    isDefault?: boolean;
};

function normalizeTimeWindowValue(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const normalized = value.trim();
    if (!/^\d{2}:\d{2}$/.test(normalized)) return null;
    const [hoursText, minutesText] = normalized.split(':');
    const hours = Number.parseInt(hoursText, 10);
    const minutes = Number.parseInt(minutesText, 10);
    if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null;
    if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function normalizePrinterSectionAssignment(value: unknown): PrinterSectionAssignment | null {
    const v = value as Partial<PrinterSectionAssignment> | null;
    if (!v || typeof v !== 'object') return null;

    const id = typeof v.id === 'string' && v.id.trim()
        ? v.id.trim()
        : `assignment-${Math.random().toString(36).slice(2, 10)}`;
    const sectionName = typeof v.sectionName === 'string' && v.sectionName.trim()
        ? v.sectionName.trim()
        : 'Default';
    const printerTarget = typeof v.printerTarget === 'string' && v.printerTarget.trim()
        ? v.printerTarget.trim()
        : null;

    return {
        id,
        sectionName,
        printerTarget,
        printMode: v.printMode === 'separate' ? 'separate' : 'combine',
        template: v.template === 'customer-copy' ? 'customer-copy' : 'kitchen',
        enabledFromTime: normalizeTimeWindowValue(v.enabledFromTime),
        enabledToTime: normalizeTimeWindowValue(v.enabledToTime),
        isDefault: !!v.isDefault || sectionName.toLowerCase() === 'default',
    };
}

function normalizePrinterSectionAssignments(
    value: unknown,
    legacySelectedTarget: string | null,
    simulatorTarget: string | null,
    legacySimulatorEnabled: boolean
): PrinterSectionAssignment[] {
    const rawAssignments = Array.isArray(value)
        ? value
            .map((item) => {
                const normalized = normalizePrinterSectionAssignment(item);
                if (!normalized) return null;
                const legacyUseSimulator = !!(item as Partial<{ useSimulator: boolean }> | null)?.useSimulator;
                return legacyUseSimulator && simulatorTarget
                    ? { ...normalized, printerTarget: simulatorTarget }
                    : normalized;
            })
            .filter((item): item is PrinterSectionAssignment => !!item)
        : [];

    const deduped: PrinterSectionAssignment[] = [];
    const seen = new Set<string>();
    let defaultAssigned = false;

    for (const assignment of rawAssignments) {
        const key = assignment.isDefault
            ? '__default__'
            : assignment.sectionName.trim().toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        const nextAssignment = {
            ...assignment,
            isDefault: assignment.isDefault || assignment.sectionName.trim().toLowerCase() === 'default',
        };
        if (nextAssignment.isDefault) defaultAssigned = true;
        deduped.push(nextAssignment);
    }

    if (!defaultAssigned) {
        deduped.unshift({
            id: 'default-printer',
            sectionName: 'Default',
            printerTarget: legacySimulatorEnabled && simulatorTarget ? simulatorTarget : legacySelectedTarget,
            printMode: 'combine',
            template: 'kitchen',
            enabledFromTime: null,
            enabledToTime: null,
            isDefault: true,
        });
    }

    return deduped;
}

export type { MarketplaceFetchMode } from './marketplace-auto-sync-settings';
export type { CashDrawerPin, CashDrawerSettings } from './cash-drawer';

export type AppSettings = MarketplaceAutoSyncSettings & MarketplaceSoundSettings & CashDrawerSettings & {
    /** Optional label displayed on printed diagnostic information for this device. */
    registerName: string;
    refreshIntervalSec: number;
    soundEnabled: boolean;
    soundId: SoundId;
    soundRepeatCount: number;
    liveOrderCardLayout: 'horizontal' | 'vertical';
    liveOrderCardsPerScreen: 3 | 4;
    liveOrderCardPreviewItems: number;

    // Caller ID Listener
    callerIdEnabled: boolean;
    aiCallAssistantEnabled: boolean;
    fallbackNumber: string;
    callerIdPort: number;
    callerIdDisplaySeconds: number;
    callerIdSipResponses: string[];

    // Kitchen printer (ESC/POS)
    printerEnabled: boolean;
    printerAutoPrint: boolean;
    /** Whether this POS handles automatic printing for in-store orders. */
    instoreOrderAutoPrintEnabled: boolean;
    instoreCustomerReceiptAutoPrintEnabled: boolean;
    instoreCustomerReceiptPrinterTarget: string | null;
    instoreCustomerReceiptEnabledFromTime: string | null;
    instoreCustomerReceiptEnabledToTime: string | null;
    instoreInstantTicketEnabledFromTime: string | null;
    instoreInstantTicketEnabledToTime: string | null;
    instoreInstantTicketEnabled: boolean;
    instoreInstantTicketPrinterTarget: string | null;

    printerSelectedTarget: string | null;
    printerSaved: SavedPrinter[];
    printerSectionAssignments: PrinterSectionAssignment[];
    /** Seconds to wait before auto-printing a new kitchen ticket. */
    printerDelayPrintSec: number;
    /** Per-device head start for other tablets before automatic claim acquisition. */
    printerClaimDelaySec: number;

    printerPaperWidth: '58mm' | '80mm';
    printerReceiptMode: PrinterReceiptMode;
    printerHighQuality: boolean;
    /** Include device-local diagnostic information on kitchen tickets when enabled. */
    printerDebugFooter: boolean;
};

const STORAGE_KEY = 'pappas-order-management.settings.v1';

let cachedSettings: AppSettings | null = null;
const listeners = new Set<(settings: AppSettings) => void>();

function isSoundId(value: unknown): value is SoundId {
    return typeof value === 'string' && SOUND_OPTIONS.some((o) => o.id === value);
}

function notifySettingsChanged(next: AppSettings) {
    cachedSettings = next;
    for (const listener of listeners) {
        try {
            listener(next);
        } catch {
            // ignore listener errors
        }
    }
}

export function subscribeAppSettings(listener: (settings: AppSettings) => void) {
    listeners.add(listener);
    if (cachedSettings) {
        try {
            listener(cachedSettings);
        } catch {
            // ignore
        }
    }
    return () => {
        listeners.delete(listener);
    };
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
    registerName: '',
    refreshIntervalSec: 30,
    ...DEFAULT_MARKETPLACE_SOUND_SETTINGS,
    soundEnabled: true,
    soundId: 'so-proud-notification',
    soundRepeatCount: 3,
    liveOrderCardLayout: 'vertical',
    liveOrderCardsPerScreen: 4,
    liveOrderCardPreviewItems: 3,
    ...DEFAULT_MARKETPLACE_AUTO_SYNC_SETTINGS,

    callerIdEnabled: false,
    aiCallAssistantEnabled: false,
    fallbackNumber: '1-800-555-0199',
    callerIdPort: 5060,
    callerIdDisplaySeconds: 8,
    callerIdSipResponses: ['100 Trying'],

    printerEnabled: false,
    printerAutoPrint: true,
    instoreOrderAutoPrintEnabled: true,
    instoreCustomerReceiptAutoPrintEnabled: false,
    instoreCustomerReceiptPrinterTarget: null,
    instoreCustomerReceiptEnabledFromTime: null,
    instoreCustomerReceiptEnabledToTime: null,
    instoreInstantTicketEnabledFromTime: null,
    instoreInstantTicketEnabledToTime: null,
    instoreInstantTicketEnabled: false,
    instoreInstantTicketPrinterTarget: null,
    ...DEFAULT_CASH_DRAWER_SETTINGS,

    printerSelectedTarget: null,
    printerSaved: [],
    printerSectionAssignments: [{
        id: 'default-printer',
        sectionName: 'Default',
        printerTarget: null,
        printMode: 'combine',
        template: 'kitchen',
        enabledFromTime: null,
        enabledToTime: null,
        isDefault: true,
    }],

    printerDelayPrintSec: 3,
    printerClaimDelaySec: 0,
    printerPaperWidth: '80mm',
    printerReceiptMode: 'text',
    printerHighQuality: true,
    printerDebugFooter: false,
};

function clampInt(value: number, min: number, max: number) {
    const n = Number.isFinite(value) ? Math.trunc(value) : min;
    return Math.min(max, Math.max(min, n));
}

export async function loadAppSettings(): Promise<AppSettings> {
    try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (!raw) {
            cachedSettings = DEFAULT_APP_SETTINGS;
            return DEFAULT_APP_SETTINGS;
        }
        const parsed = JSON.parse(raw) as Partial<AppSettings> | null;

        const diagnosticSettings = normalizeDiagnosticSettings(parsed);

        const refreshIntervalSec = clampInt(
            typeof parsed?.refreshIntervalSec === 'number' ? parsed.refreshIntervalSec : DEFAULT_APP_SETTINGS.refreshIntervalSec,
            5,
            600
        );

        const soundRepeatCount = clampInt(
            typeof parsed?.soundRepeatCount === 'number' ? parsed.soundRepeatCount : DEFAULT_APP_SETTINGS.soundRepeatCount,
            1,
            10
        );

        const soundId: SoundId = isSoundId(parsed?.soundId) ? parsed!.soundId : DEFAULT_APP_SETTINGS.soundId;

        const soundEnabled = typeof (parsed as any)?.soundEnabled === 'boolean'
            ? (parsed as any).soundEnabled
            : DEFAULT_APP_SETTINGS.soundEnabled;
        const liveOrderCardLayout = (parsed as any)?.liveOrderCardLayout === 'horizontal'
            ? 'horizontal'
            : 'vertical';
        const liveOrderCardsPerScreen = (parsed as any)?.liveOrderCardsPerScreen === 3 ? 3 : 4;
        const liveOrderCardPreviewItems = typeof (parsed as any)?.liveOrderCardPreviewItems === 'number' ? (parsed as any).liveOrderCardPreviewItems : 3;
        const marketplaceSettings = normalizeMarketplaceAutoSyncSettings(parsed);

        const callerIdEnabled = typeof (parsed as any)?.callerIdEnabled === 'boolean'
            ? (parsed as any).callerIdEnabled
            : DEFAULT_APP_SETTINGS.callerIdEnabled;
            
        const aiCallAssistantEnabled = typeof (parsed as any)?.aiCallAssistantEnabled === 'boolean'
            ? (parsed as any).aiCallAssistantEnabled
            : DEFAULT_APP_SETTINGS.aiCallAssistantEnabled;
            
        const fallbackNumber = typeof (parsed as any)?.fallbackNumber === 'string'
            ? (parsed as any).fallbackNumber
            : DEFAULT_APP_SETTINGS.fallbackNumber;
            
        const callerIdPort = clampInt(
            typeof (parsed as any)?.callerIdPort === 'number' ? (parsed as any).callerIdPort : DEFAULT_APP_SETTINGS.callerIdPort,
            1,
            65535
        );
        
        const callerIdDisplaySeconds = clampInt(
            typeof (parsed as any)?.callerIdDisplaySeconds === 'number' ? (parsed as any).callerIdDisplaySeconds : DEFAULT_APP_SETTINGS.callerIdDisplaySeconds,
            2,
            60
        );

        const callerIdSipResponses = Array.isArray((parsed as any)?.callerIdSipResponses)
            ? (parsed as any).callerIdSipResponses
            : DEFAULT_APP_SETTINGS.callerIdSipResponses;

        const printerEnabled = typeof (parsed as any)?.printerEnabled === 'boolean'
            ? (parsed as any).printerEnabled
            : DEFAULT_APP_SETTINGS.printerEnabled;

        const printerAutoPrint = typeof (parsed as any)?.printerAutoPrint === 'boolean'
            ? (parsed as any).printerAutoPrint
            : DEFAULT_APP_SETTINGS.printerAutoPrint;
        const instoreOrderAutoPrintEnabled = typeof (parsed as any)?.instoreOrderAutoPrintEnabled === 'boolean'
            ? (parsed as any).instoreOrderAutoPrintEnabled
            : DEFAULT_APP_SETTINGS.instoreOrderAutoPrintEnabled;
        const instoreCustomerReceiptSettings = normalizeInstoreCustomerReceiptSettings(parsed);
        const instoreInstantTicketSettings = normalizeInstoreInstantTicketSettings(parsed);
        const cashDrawerSettings = normalizeCashDrawerSettings(parsed);

        const printerSelectedTarget = typeof (parsed as any)?.printerSelectedTarget === 'string'
            ? (parsed as any).printerSelectedTarget
            : DEFAULT_APP_SETTINGS.printerSelectedTarget;

        const legacySimulatorEnabled = typeof (parsed as any)?.printerSimulator === 'boolean'
            ? (parsed as any).printerSimulator
            : false;
        const legacyHasSimulatorAssignment = Array.isArray((parsed as any)?.printerSectionAssignments)
            && (parsed as any).printerSectionAssignments.some((assignment: any) => !!assignment?.useSimulator);
        const shouldEnsureSimulatorPrinter = legacySimulatorEnabled || legacyHasSimulatorAssignment;
        let printerSaved: SavedPrinter[] = Array.isArray((parsed as any)?.printerSaved)
            ? ((parsed as any).printerSaved as unknown[]).filter(isSavedPrinter)
            : DEFAULT_APP_SETTINGS.printerSaved;
        let simulatorTarget: string | null = null;
        const existingSimulator = printerSaved.find((printer) => isSimulatorPrinterTarget(printer.target)) || null;
        if (existingSimulator) {
            simulatorTarget = existingSimulator.target;
        } else if (shouldEnsureSimulatorPrinter) {
            const simulatorPrinter = createSimulatorSavedPrinter();
            printerSaved = [simulatorPrinter, ...printerSaved];
            simulatorTarget = simulatorPrinter.target;
        }
        const printerSectionAssignments = normalizePrinterSectionAssignments(
            (parsed as any)?.printerSectionAssignments,
            printerSelectedTarget,
            simulatorTarget,
            legacySimulatorEnabled
        );

        const printerDelayPrintSec = clampInt(
            typeof parsed?.printerDelayPrintSec === 'number'
                ? parsed.printerDelayPrintSec
                : DEFAULT_APP_SETTINGS.printerDelayPrintSec,
            0,
            120
        );

        const printerClaimDelaySec = clampInt(
            typeof parsed?.printerClaimDelaySec === 'number'
                ? parsed.printerClaimDelaySec
                : DEFAULT_APP_SETTINGS.printerClaimDelaySec,
            0,
            120
        );

        const result: AppSettings = {
            registerName: diagnosticSettings.registerName,
            refreshIntervalSec,
            ...normalizeMarketplaceSoundSettings(parsed, SOUND_OPTIONS),
            soundEnabled,
            soundId,
            soundRepeatCount,
            liveOrderCardLayout,
            liveOrderCardsPerScreen,
            liveOrderCardPreviewItems,
            ...marketplaceSettings,

            callerIdEnabled,
            aiCallAssistantEnabled,
            fallbackNumber,
            callerIdPort,
            callerIdDisplaySeconds,
            callerIdSipResponses,

            printerEnabled,
            printerAutoPrint,
            instoreOrderAutoPrintEnabled,
            ...instoreCustomerReceiptSettings,
            ...instoreInstantTicketSettings,
            ...cashDrawerSettings,

            printerSelectedTarget,
            printerSaved,
            printerSectionAssignments,

            printerDelayPrintSec,
            printerClaimDelaySec,
            printerPaperWidth: parsed?.printerPaperWidth === '58mm' ? '58mm' : '80mm',
            printerReceiptMode: normalizePrinterReceiptMode(parsed?.printerReceiptMode),
            printerHighQuality: typeof (parsed as any)?.printerHighQuality === 'boolean'
                ? (parsed as any).printerHighQuality
                : DEFAULT_APP_SETTINGS.printerHighQuality,
            printerDebugFooter: diagnosticSettings.printerDebugFooter,
        };
        cachedSettings = result;
        return result;
    } catch {
        cachedSettings = DEFAULT_APP_SETTINGS;
        return DEFAULT_APP_SETTINGS;
    }
}

export async function saveAppSettings(settings: AppSettings): Promise<AppSettings> {
    const diagnosticSettings = normalizeDiagnosticSettings(settings);
    const instoreCustomerReceiptSettings = normalizeInstoreCustomerReceiptSettings(settings);
    const instoreInstantTicketSettings = normalizeInstoreInstantTicketSettings(settings);
    const cashDrawerSettings = normalizeCashDrawerSettings(settings);
    const marketplaceSyncWindow = normalizeMarketplaceSyncWindow({
        startTime: settings.marketplaceSyncStartTime,
        endTime: settings.marketplaceSyncEndTime,
    });
    const normalized: AppSettings = {
        registerName: diagnosticSettings.registerName,
        refreshIntervalSec: clampInt(settings.refreshIntervalSec, 5, 600),
        ...normalizeMarketplaceSoundSettings(settings, SOUND_OPTIONS),
        soundEnabled: !!settings.soundEnabled,
        soundId: settings.soundId,
        soundRepeatCount: clampInt(settings.soundRepeatCount, 1, 10),
        liveOrderCardLayout: settings.liveOrderCardLayout === 'horizontal' ? 'horizontal' : 'vertical',
        liveOrderCardsPerScreen: settings.liveOrderCardsPerScreen === 3 ? 3 : 4,
        liveOrderCardPreviewItems: settings.liveOrderCardPreviewItems || 3,
        ...normalizeMarketplaceAutoSyncSettings(settings),

        callerIdEnabled: !!settings.callerIdEnabled,
        aiCallAssistantEnabled: !!settings.aiCallAssistantEnabled,
        fallbackNumber: settings.fallbackNumber || '1-800-555-0199',
        callerIdPort: clampInt(settings.callerIdPort, 1, 65535),
        callerIdDisplaySeconds: clampInt(settings.callerIdDisplaySeconds, 2, 60),
        callerIdSipResponses: Array.isArray(settings.callerIdSipResponses) ? settings.callerIdSipResponses : ['100 Trying'],

        printerEnabled: !!settings.printerEnabled,
        printerAutoPrint: !!settings.printerAutoPrint,
        instoreOrderAutoPrintEnabled: settings.instoreOrderAutoPrintEnabled !== false,
        ...instoreCustomerReceiptSettings,
        ...instoreInstantTicketSettings,
        ...cashDrawerSettings,

        printerSelectedTarget: settings.printerSelectedTarget ? String(settings.printerSelectedTarget) : null,
        printerSaved: Array.isArray(settings.printerSaved) ? settings.printerSaved.filter(isSavedPrinter) : [],
        printerSectionAssignments: normalizePrinterSectionAssignments(
            settings.printerSectionAssignments,
            settings.printerSelectedTarget ? String(settings.printerSelectedTarget) : null,
            null,
            false
        ),

        printerDelayPrintSec: clampInt(settings.printerDelayPrintSec, 0, 120),
        printerClaimDelaySec: clampInt(settings.printerClaimDelaySec ?? 0, 0, 120),
        printerPaperWidth: settings.printerPaperWidth === '58mm' ? '58mm' : '80mm',
        printerReceiptMode: normalizePrinterReceiptMode(settings.printerReceiptMode),
        printerHighQuality: !!settings.printerHighQuality,
        printerDebugFooter: diagnosticSettings.printerDebugFooter,
    };

    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));

    // Notify in-app listeners so other screens (e.g. Orders) immediately react.
    notifySettingsChanged(normalized);
    return normalized;
}
