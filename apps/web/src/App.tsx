import { RosterContext, useRosterMachines } from "./lib/rosterStore.ts";
import { PagePcs } from "./components/PagePcs.tsx";
import { type CSSProperties, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Bell, CircleHelp, Ellipsis, Folder, FolderInput, FolderOpen, Forward, Inbox, Link, ListOrdered, PanelsTopLeft, Search, Settings as SettingsGlyph, TextSearch, X } from "lucide-react";

import type { HerdrPane, PaneDirection } from "../../../packages/protocol/protocol.ts";
import { authenticate, declinePendingKey, movePaneBeside, shareSeen, swapPaneWith } from "./lib/api.ts";
import { queueBadgeCounts, useAgentQueue } from "./lib/agentQueue.ts";
import { AgentQueueDialog, QueueFootEntry } from "./components/AgentQueueDialog.tsx";
import type { ContinueInTarget } from "./components/ContinueInDialog.tsx";
import { canContinueAgent, filterContinueTargets } from "../../../packages/protocol/continues.ts";
import { useContinuesByMachine } from "./lib/useContinuesOffered.ts";
import { openGroupItems, useGroupClosedWhenEmpty, useMoreMenu } from "./lib/moreMenu.ts";
import { displayPaneTitle, tabPaneTitle } from "./components/SidebarParts.tsx";
import { endSignIn } from "./lib/signOut.ts";
import { type PaneActions } from "./components/PaneCanvas.tsx";
import { MachineSessionsProvider } from "./lib/machineSessionContext.tsx";
import { paneCovered, paneContentKey, paneContentPresented } from "./lib/panePresentation.ts";
import { finishPaneTiming, firstScreenPaint, startPaneTiming } from "./lib/deviceTimings.ts";
import { paneTabPanelLabel } from "./lib/paneRegion.ts";
import { AccessGate } from "./components/AccessGate.tsx";
import { SetupGuideResume } from "./components/SetupGuideResume.tsx";
import { useOtherDevice, useSetupGuide } from "./lib/useSetupGuide.ts";
import { armHints, browserStorage, setupRowState } from "./lib/firstHints.ts";
import { alertsFailed, alertsHere, alertsSurfaces } from "./lib/setupGuideFlow.ts";
import { pushSupported, registeredPushEndpoint } from "./lib/push.ts";
import { confirmation } from "./lib/pushConfirm.ts";
import { SetupProgressRow } from "./components/SetupProgressRow.tsx";
import { askAddConnection } from "./lib/addConnectionRequest.ts";
import { FirstStartHints } from "./components/FirstStartHints.tsx";
import { useUnsentRecovery } from "./lib/useUnsentRecovery.ts";
import { usePreferencesSync } from "./lib/preferencesSync.ts";
import { setTabLabelLearning, settleTabLabels, subscribeTabLabels } from "./lib/tabLabels.ts";
import { customTabLabel, tabLabel } from "./lib/tabName.ts";
import { loadedOnSettingsEntry } from "./lib/settingsHistory.ts";
import { useSettingsDialog } from "./lib/useSettingsDialog.ts";
import { usePhoneSheetBack } from "./lib/sheetHistory.ts";
import { SHEET_QUERY } from "./lib/sheets.ts";
import { linksSomewhere, readLink } from "./lib/deepLink.ts";
import { pageAddress, pageSearch } from "./lib/pageQuery.ts";
import { copyText } from "./lib/clipboard.ts";
import { AppLayoutContext, appLayoutOf, MachineContext } from "./lib/machineContext.tsx";
import { addPcExit, addPcMoreItem, MachineActionBanner, MachineSidebar } from "./components/MachineSidebar.tsx";
import { HeaderPcSwitch } from "./components/HeaderPcSwitch.tsx";
import { machineTitle } from "./lib/relay/otherPcs.ts";
import { machineLogoutWarning } from "./components/MachineLogoutMark.tsx";
import { SidebarResizer } from "./components/SidebarResizer.tsx";
import { SidebarRail } from "./components/SidebarRail.tsx";
import { LensToggle } from "./components/LensToggle.tsx";
import { BackgroundAgentAnnouncer } from "./components/BackgroundAgentAnnouncer.tsx";
import { type PanePresence, type SidebarActivity, SidebarActivityProvider, useSidebarActivity, useSidebarActivityState } from "./lib/sidebarActivity.tsx";
import { useAgentStateStamping } from "./lib/useAgentStateSince.ts";
import { FilePanelResizer } from "./components/FilePanelResizer.tsx";
import { RowMenu, type RowMenuItem } from "./components/RowMenu.tsx";
import { headerCrumb, showsChat } from "./lib/headerCrumb.ts";
import { type Machine, LOCAL_MACHINE, paneStorageId } from "../../../packages/protocol/machines.ts";
import { inNativeApp } from "./lib/nativeApp.ts";
import { useTellAppWhichPc } from "./lib/useTellAppWhichPc.ts";
import { serverIdOfPath, shellMode } from "./lib/shellMode.ts";
import { usePairedNotices } from "./lib/usePairedNotices.ts";
import { takeAuthTokenFromUrl } from "./lib/authLink.ts";
import { rosterPanes } from "./lib/dagPane.ts";
import { lastViewedPane, rememberViewedPane } from "./lib/lastViewedPane.ts";
import { movedSidebarPins, sidebarPinKey } from "./lib/sidebarPins.ts";
import { movedAgentGroup } from "./lib/namedAgentGroups.ts";
import { ReorderContext } from "./lib/machineContext.tsx";
import { pcLoadOn, phoneInboxOn, shownSidebarLists, useSettings } from "./lib/settings.ts";
import { usePaneLocked } from "./lib/paneLocks.ts";
import { useHiddenMachines, useShownMachines } from "./lib/hiddenMachines.ts";
import { formatKeys, shortcutDisplayKeys, useShortcuts } from "./lib/shortcuts.ts";
import { useHerdrPrefixKeys } from "./lib/herdrKeys.ts";
import { useMediaQuery } from "./lib/useMediaQuery.ts";
import { CRAMPED_QUERY, soloPane, tabRowHidden, withoutTabTwins } from "./lib/paneCanvas.ts";
import { useTabSheet } from "./lib/useTabSheet.ts";
import type { PaneView, PaneControls } from "./lib/actions.ts";
import { removePushSubscription } from "./lib/push.ts";
import { resetPushHealth, usePushHealth } from "./lib/pushHealth.ts";
import { useUpdates } from "./lib/updates.ts";
import { desktopUpdateBridge, useDesktopUpdate } from "./lib/desktopUpdate.ts";
import { DesktopUpdateNotice, UpdateNotice } from "./components/UpdateControls.tsx";
import { RestoreNotice } from "./components/RestoreNotice.tsx";
import { LanExposureNotice } from "./components/LanExposureNotice.tsx";
import { PushHealthNotice } from "./components/PushHealthNotice.tsx";
import { RelayNotice } from "./components/RelayNotice.tsx";
import { MoveSuggestion } from "./components/MoveSuggestion.tsx";
import { SecurityNotice } from "./components/SecurityNotice.tsx";
import { InstallHint } from "./components/InstallHint.tsx";
import { DesktopAppHint } from "./components/DesktopAppHint.tsx";
import { DevicePairedNotice, DeviceRemovedNotice } from "./components/DevicePairedNotice.tsx";
import { UnconfirmedPcNotices } from "./components/UnconfirmedPcNotices.tsx";
import { hostedAccountItems } from "./components/AccountHead.tsx";
import { useHostedSignIn } from "./lib/account/hostedSignIn.ts";
import { ownWindowHere } from "./lib/account/addThisPc.ts";
import { desktopAccount } from "./lib/account/desktop.ts";
import { PendingKeys } from "./components/PendingKeys.tsx";
import { RelayPairingPrompt } from "./components/RelayPairingPrompt.tsx";
import { RemotePairingPrompt } from "./components/RemotePairingPrompt.tsx";
import { useOwnWindowPrompts } from "./lib/useOwnWindowPrompts.ts";
import { TelemetryNotice } from "./components/TelemetryControls.tsx";
import { folderQueryFor } from "./lib/paletteFolders.ts";
import { WebPanel } from "./components/WebPanel.tsx";
import { WebPanelContext } from "./lib/webPanel.ts";
import { directHostOf, useDirectNotice } from "./lib/directNotice.ts";
import { relayNoticeOf, useRelayNotice } from "./lib/relayNotice.ts";
import { useAccountSignedIn } from "./lib/account/useAccountSignedIn.ts";
import { usePaneObserving } from "./lib/paneObserving.ts";
import { OpenFileContext } from "./lib/filePaths.ts";
import { useAccessState, useLockedRef, usePairFromAddress } from "./lib/useAccess.ts";
import { useLocalHealth } from "./lib/useLocalHealth.ts";
import { useMachinesRef, useRecentFolderMemory, useRefetchTimer, useRosterError, useRosterEvents, useRosterLoader, useRosterState } from "./lib/useMachineRoster.ts";
import { useMachineDialog } from "./lib/useMachineDialog.ts";
import { useNewSessionMachine, useNewSessionState, useSessionHistoryList } from "./lib/useNewSessionDialog.ts";
import { useCommandPalette } from "./lib/useCommandPalette.ts";
import { useRenameRequest } from "./lib/useRenameRequest.ts";
import { useSearchRequest } from "./lib/useSearchRequest.ts";
import { fileViewerKey, useFilePanels } from "./lib/useFilePanels.ts";
import { usePaneCoverage } from "./lib/usePaneCoverage.ts";
import { useT } from "./lib/i18n.ts";
import { useConnectionChip, useServerMessageHandler } from "./lib/useConnectionChip.ts";
import { connectionWord, useHeaderConnection } from "./lib/headerConnection.ts";
import { useRestoreHeld } from "./lib/pageRestore.ts";
import { StatusBar } from "./components/StatusBar.tsx";
import { PcLoadStatus } from "./components/MachineStats.tsx";
import { SessionSummaryContext, type SessionSummary, nextWaitingTarget, pageTitle, sessionCountsAcross, setIconBadge, tabPosition, useDrawerDialog, useWaitingRosters, waitingElsewhere, waitingTargets } from "./lib/headerSessions.ts";
import { carryMovedPane, keptMoveView, movedView } from "./lib/paneMove.ts";
import { useScreenWakeLock } from "./lib/wakeLock.ts";
import { useSidebarLayout } from "./lib/useSidebarLayout.ts";
import { useSidebarPeek } from "./lib/sidebarPeek.ts";
import { useAlertPrefs, useAlertRefs } from "./lib/useAlerts.ts";
import { useAlertSignals } from "./lib/useAlertSignals.ts";
import { useNotificationState, useNotificationSwitch } from "./lib/useNotifications.ts";
import { alertsBell } from "./lib/alertsBell.ts";
import { type SplitTarget } from "./lib/split.ts";
import { paneMoveNotice, useLayoutNotice, useLayoutRefused, useMoveRefused } from "./lib/useLayoutNotice.ts";
import { PanePressContext } from "./lib/paneSubmitContext.ts";
import { CrashProbe, RegionCrash } from "./components/AppCrash.tsx";
import { RenderBoundary } from "./components/RenderBoundary.tsx";
import { usePaneLens, usePaneLensState, usePaneViewPicks } from "./lib/usePaneLens.ts";
import { useCountedInboxWays, useShownCount } from "./lib/usageCounters.ts";
import { moreFilesRun } from "./lib/appCounting.ts";
import { useSplitLayout, useSplitRecheck, useSplitState } from "./lib/useSplitView.ts";
import { linkSelects, useLinkLanding, useMachineGone, useNotificationTargets, useSelectedLayout, useSelectedMachine, useSelectedPane, useSelectionMark, useSelectionState, useSelectPane, useSelectTarget } from "./lib/useSelection.ts";
import { useAddressBar } from "./lib/useAddressBar.ts";
import { useInbox, useInboxShell, wayInOpensThread } from "./lib/useInbox.ts";
import { inboxOrder } from "./lib/agentInbox.ts";
import { layoutCells } from "./lib/layoutMap.ts";
import { pageStartsInInbox, useInboxMode } from "./lib/inboxMode.ts";
import { buildModeMoreItems, buildModeThreadItems, canContinueInboxThread, useInboxThreadClose } from "./lib/inboxThreadClose.ts";
import { useInboxThreadMoveMenu } from "./lib/inboxThreadMove.ts";
import { useKeptPaneBoxes } from "./lib/coveredPane.ts";
import { InboxList, type InboxListProps } from "./components/InboxList.tsx";
import { InboxConnecting, threadDisplayName, ThreadTop, type ThreadProps } from "./components/InboxMode.tsx";
import { PaneCloseConfirm } from "./components/PaneCloseConfirm.tsx";
import { InboxRail, type InboxRailProps } from "./components/InboxRail.tsx";
import { OvisMark } from "./components/OvisMark.tsx";
import { sessionMenuLines, sizeWords, useSessionStats, workedWords } from "./lib/sessionStats.ts";
import { LazyFilesHost, LazySurface } from "./components/LazySurface.tsx";
import { FapThreadView, FilesDialog, SettingsDialog, SetupGuide } from "./components/lazySurfaces.ts";
import { FileViewer } from "./components/lazyViewers.ts";
import { readFapLink, stripFapParams, writeFapParams, type FapSurfaceLink } from "./lib/fapSurface.ts";

import { AppHeader, AppStarting, HeaderNote } from "./AppHeader.tsx";
import { AppPaneSlots } from "./AppPaneSlots.tsx";
import { AppDialogs } from "./AppDialogs.tsx";
import { useAppActions } from "./lib/useAppActions.ts";
const APP_TITLE = "Ovis";

// the agent inbox's list and thread read the activity this provides, as the sidebar does
function ActivityInboxList(props: Omit<InboxListProps, "activity">) {
  return <InboxList {...props} activity={useSidebarActivity()} />;
}
function ActivityThreadTop({ thread, ...props }: { thread: Omit<ThreadProps, "activity"> | null; note: ReactNode; controls: ReactNode }) {
  const activity = useSidebarActivity();
  return <ThreadTop {...props} thread={thread === null ? null : { ...thread, activity }} />;
}
function SummaryInboxRail({ onOpen, ...props }: Omit<InboxRailProps, "waiting"> & { onOpen: (machineId: string, paneId: string) => void }) {
  return <SessionSummaryContext.Consumer>{({ rail }) => {
    const next = rail?.next ?? null;
    return <InboxRail {...props} waiting={next !== null ? { count: rail?.count ?? 0, open: () => onOpen(next.machineId, next.paneId) } : null} />;
  }}</SessionSummaryContext.Consumer>;
}

function RosterActivity({ listed, shown, selectedMachineId, selectedPaneId, presentedPaneId, panePresence, onOpen, listShown = false, activityRef, children }: {
  listed: Machine[]; shown: Machine[]; selectedMachineId: string; selectedPaneId: string | null; presentedPaneId: string | null;
  panePresence: () => PanePresence; onOpen: (machineId: string, paneId: string) => void;
  /** the agent inbox's list is shown over the pane: the page is named Ovis, and the rail counts from no thread */
  listShown?: boolean;
  /** where App's ways into the inbox read the activity they place the open pane's row by */
  activityRef?: { current: SidebarActivity | null };
  children: ReactNode;
}) {
  const machines = useRosterMachines(listed);
  const sidebarMachines = useRosterMachines(shown);
  const activity = useSidebarActivityState(machines, selectedMachineId, presentedPaneId, panePresence, shareSeen);
  useAgentStateStamping(machines, activity);
  if (activityRef) activityRef.current = activity;

  const machine = machines.find((m) => m.id === selectedMachineId);
  const pane = machine?.snapshot?.panes.find((p) => p.pane_id === selectedPaneId);
  const title = pane ? displayPaneTitle(pane) : null;
  const tabTitle = pane && !listShown ? tabPaneTitle(pane) : null;
  const workspace = machine?.snapshot?.workspaces.find((w) => w.workspace_id === pane?.workspace_id)?.label ?? pane?.workspace_id;
  const name = machineTitle(machine, selectedMachineId);
  const waitingRosters = useWaitingRosters(sidebarMachines, machine, activity.status);
  const sessionTally = sessionCountsAcross(waitingRosters);
  useEffect(() => {
    document.title = pageTitle(tabTitle, APP_TITLE, sessionTally.waiting);
  }, [tabTitle, sessionTally.waiting]);
  // the badge is the app's, shared with other windows: one that has read no roster yet leaves it alone; once one has,
  // the badge follows this window's count as the title does, cleared when its rosters go away
  const hasWaitingRoster = waitingRosters.length > 0;
  const badgeOwned = useRef(false);
  useEffect(() => {
    if (hasWaitingRoster) badgeOwned.current = true;
    if (badgeOwned.current) setIconBadge(sessionTally.waiting);
  }, [hasWaitingRoster, sessionTally.waiting]);
  const nextWaiting = nextWaitingTarget(waitingRosters, { machineId: selectedMachineId, paneId: selectedPaneId });
  const nextMachine = nextWaiting?.machineId;
  const nextPane = nextWaiting?.paneId;
  const elsewhere = waitingElsewhere(waitingRosters, { machineId: selectedMachineId, paneId: selectedPaneId });
  const railFrom = { machineId: selectedMachineId, paneId: listShown ? null : selectedPaneId };
  const railNext = nextWaitingTarget(waitingRosters, railFrom);
  const railCount = waitingTargets(waitingRosters, railFrom);
  const railMachine = railNext?.machineId;
  const railPane = railNext?.paneId;
  const summary = useMemo(() => ({
    title,
    crumb: title !== null && workspace !== undefined ? headerCrumb({ machine: name, machineCount: machines.length, workspace, title, cwd: pane?.cwd }) : null,
    waiting: sessionTally.waiting,
    openNext: nextMachine !== undefined && nextPane !== undefined ? () => onOpen(nextMachine, nextPane) : null,
    elsewhere,
    rail: { count: railCount, next: railMachine !== undefined && railPane !== undefined ? { machineId: railMachine, paneId: railPane } : null },
  }), [title, workspace, name, machines.length, pane?.cwd, sessionTally.waiting, nextMachine, nextPane, onOpen, elsewhere, railCount, railMachine, railPane]);
  return <SidebarActivityProvider value={activity}><SessionSummaryContext.Provider value={summary}>
    <BackgroundAgentAnnouncer machines={sidebarMachines} openMachineId={selectedMachineId} openPaneId={presentedPaneId} />
    {children}
  </SessionSummaryContext.Provider></SidebarActivityProvider>;
}

export function App() {
  const t = useT();
  const apple = /Mac|iPhone|iPad/.test(navigator.platform);
  const { settings, resolvedTheme, resolvedEntry, resolvedLanguage, update: updateSettings } = useSettings();
  const hiddenMachines = useHiddenMachines();
  const { alerts, alertsRef, alertsOn, alertsOnRef } = useAlertPrefs({ settings, resolvedLanguage });
  const { locked, setLocked, lockReason, pairCode, consumePairCode, pairingUnconfirmed, onPaired, auth, canSignOut, security, readBridgeHealth } = useAccessState({ ui: settings.uiFontFamily, chat: settings.chatFontFamily });
  const desktop = desktopAccount() !== null;
  const desktopDrive = desktop && locked === false && auth?.role === "drive" && ownWindowHere(auth) && shellMode() !== "relay";
  const { machineSessions, machines, store, setMachines, machineRosterLoaded, setMachineRosterLoaded, desktopAccountVisible } = useRosterState(desktopDrive);
  const [initialLink] = useState(() => {
    if (!linksSomewhere(pageSearch())) return null;
    const link = readLink(pageSearch());
    return loadedOnSettingsEntry() ? { ...link, settings: null, section: null } : link;
  });
  const [fapSurface, setFapSurface] = useState<{
    readonly link: FapSurfaceLink | null;
    readonly open: boolean;
    readonly activated: boolean;
  }>(() => {
    const initial = readFapLink(pageSearch());
    return { link: initial, open: initial !== null, activated: initial !== null };
  });
  const fapLink = fapSurface.link;
  const fapOpen = fapSurface.open;
  const fapActivated = fapSurface.activated;
  const fapOpenRef = useRef(fapOpen);
  fapOpenRef.current = fapOpen;
  const closeFapSurface = useCallback(() => {
    fapOpenRef.current = false;
    setFapSurface((prev) => (prev.open ? { ...prev, open: false } : prev));
    const nextSearch = stripFapParams(pageSearch());
    if (nextSearch !== pageSearch()) {
      window.history.replaceState(window.history.state, "", pageAddress(window.location.pathname, nextSearch, window.location.hash));
    }
  }, []);
  const toggleFapSurface = useCallback(() => {
    const nextOpen = !fapOpenRef.current;
    fapOpenRef.current = nextOpen;
    if (nextOpen) {
      const active = fapLink ?? {};
      setFapSurface({ link: active, open: true, activated: true });
      const nextSearch = writeFapParams(pageSearch(), active);
      if (nextSearch !== pageSearch()) {
        window.history.replaceState(window.history.state, "", pageAddress(window.location.pathname, nextSearch, window.location.hash));
      }
    } else {
      setFapSurface((prev) => (prev.open ? { ...prev, open: false } : prev));
      const nextSearch = stripFapParams(pageSearch());
      if (nextSearch !== pageSearch()) {
        window.history.replaceState(window.history.state, "", pageAddress(window.location.pathname, nextSearch, window.location.hash));
      }
    }
  }, [fapLink]);
  const handleFapThreadChange = useCallback((threadId: string | undefined, harness?: string) => {
    setFapSurface((prev) => {
      const next: FapSurfaceLink = {
        ...(prev.link ?? {}),
        threadId,
        ...(harness !== undefined ? { harness } : {}),
      };
      const nextSearch = writeFapParams(pageSearch(), next);
      if (nextSearch !== pageSearch()) {
        window.history.replaceState(window.history.state, "", pageAddress(window.location.pathname, nextSearch, window.location.hash));
      }
      return { ...prev, link: next };
    });
  }, []);
  const handleFapPop = useCallback((search: string) => {
    const parsed = readFapLink(search);
    if (parsed !== null) {
      fapOpenRef.current = true;
      setFapSurface({ link: parsed, open: true, activated: true });
    } else if (fapOpenRef.current) {
      fapOpenRef.current = false;
      setFapSurface((prev) => (prev.open ? { ...prev, open: false } : prev));
    }
  }, []);
  useRecentFolderMemory({ machines });
  const { selectedMachineId, setSelectedMachineId, selectedMachine, snapshot } = useSelectedMachine({ initialLink, machines });
  const { machinesRef } = useMachinesRef({ machines, store });
  const [updateRemote, setUpdateRemote] = useState(false);
  const { machineDialog, setMachineDialog, addPcPreset, setAddPcPreset, addPcFocusReturn, closeMachineDialog } = useMachineDialog();
  const { newSessionMachineId, setNewSessionMachineId } = useNewSessionMachine();
  // a PC this one only watches there (Machine.view_only) is drawn as a watching device draws every PC
  const viewOnly = (machineId: string): boolean => auth?.role === "watch" || machines.find((machine) => machine.id === machineId)?.view_only === true;
  const { health, localFreshness, shownHealth, readLocalHealth } = useLocalHealth();
  useTellAppWhichPc(health === null ? undefined : health.web_ui?.server_id ?? "", machines.find((machine) => machine.id === LOCAL_MACHINE)?.name);
  const exposure = health?.lan_exposure ?? health?.direct_exposure;
  const exposureDirect = !health?.lan_exposure || health.lan_exposure.direct === true;
  const noticeScope = serverIdOfPath(window.location.pathname) ?? "";
  const directNotice = useDirectNotice(noticeScope, directHostOf(health));
  const accountSignedIn = useAccountSignedIn();
  const relayNoticeInfo = relayNoticeOf(health, accountSignedIn !== null);
  const relayNotice = useRelayNotice(noticeScope, relayNoticeInfo);
  const { error, setError, carrierLost, setCarrierLost } = useRosterError();
  const { layoutNotice, setLayoutNotice } = useLayoutNotice();
  const pendingAccess = locked === true ? false : auth === null ? undefined : auth.authenticated && auth.role === "drive" && auth.via !== "open";
  const { pairedNotices, setPairedNotices, dismissPairedNotice, relayPairings, setRelayPairings, remotePairings, setRemotePairings, removedNotices, setRemovedNotices, dismissRemovedNotice, pendingKeys, setPendingKeys, clearPendingKeys } = usePairedNotices(pendingAccess, auth?.role === "watch");
  const ownWindow = ownWindowHere(health?.auth);
  const { prompts, reread: rereadOwnJoins } = useOwnWindowPrompts(relayPairings, pendingKeys, { ownWindow, unlocked: locked === false, machineSessions });
  const updates = useUpdates(locked === false);
  const desktopUpdate = useDesktopUpdate();
  const { selectedPaneId, setSelectedPaneId, notificationViewTarget, notificationViewTargetRef, setNotificationViewTarget, terminalPeek, setTerminalPeek, endPeek, pendingLink, linkLanded, setLinkLanded, rosterSeq, linkSince, selectionSince, rosterTick, setRosterTick, linkTick, setLinkTick } = useSelectionState({ initialLink });
  const { otherRecheck, otherRosterTick, setOtherRosterTick } = useSplitRecheck();
  const { rosterIn, pendingFile, selectionHint, headerNote, setHeaderNote, note: linkNote, autoSelected, setAutoSelected } = useLinkLanding({ initialLink, otherRecheck, setOtherRosterTick, pendingLink, rosterSeq, setRosterTick, linkLanded, t });
  const inboxMode = useInboxMode({ startsIn: () => pageStartsInInbox(phoneInboxOn(settings), window.matchMedia?.(SHEET_QUERY).matches === true, initialLink) });
  const { drawerOpen, setDrawerOpen, drawerOpenRef, toggleDrawerByButton, secondTapOfOpening, wideScreen, sidebarCollapsed, setSidebarCollapsed, sidebarWidth, setSidebarWidth, filePanelAvailable, filePanelWidth, setFilePanelWidth, sidebarFilterRequest, openSidebarFilter } = useSidebarLayout({ initialLink, drawerBlocked: inboxMode.drawerBlocked });
  const inbox = useInbox({ on: inboxMode.on, initialLink, drawerOpenRef });
  const note = headerNote === "pane-closed" && inboxMode.on ? t("That link's chat is closed") : linkNote;
  const { peeking: sidebarPeeking, sidebarRef: peekSidebarRef, toggleRef: peekToggleRef, toggleHandlers: peekToggleHandlers, sidebarHandlers: peekSidebarHandlers } = useSidebarPeek(settings.sidebarPeek && wideScreen && sidebarCollapsed);
  const { selectionRef, movingPanes } = useSelectionMark({ selectedMachineId, selectedPaneId });
  const { lens, setLens, viewPicks, setViewPicks } = usePaneLensState();
  const { split, setSplit, soloSlot, endSplit, splitRef, splitShownRef, lastKeyAtRef, paneDragging, setPaneDragging, gridDrop, gridDropRef, showGridDrop, hideDropTarget, clearDropPreview, paneAreaRef, tabDrag, draggedPaneRef, markSwap, markMove } = useSplitState();
  useKeptPaneBoxes(paneAreaRef, inbox.shown);
  const { paletteOpen, paletteQuery, openPalette, setPaletteOpen } = useCommandPalette();
  const paneControls = useRef<PaneControls | null>(null);
  const [findRequest, setFindRequest] = useState<{ paneId: string | null; serial: number }>({ paneId: null, serial: 0 });
  const { searchRequest, requestSearch } = useSearchRequest(setDrawerOpen);
  const searchable = (machineId: string, pane: HerdrPane, lens: PaneView): boolean =>
    showsChat(pane, lens) && machineSessions.peek(machineId)?.socket.canSearchConversation() === true;
  const { renameRequest, requestRename, clearRenameRequest } = useRenameRequest(selectedMachineId, selectedPaneId);
  const { renameRequest: closeTabRequest, requestRename: requestCloseTab, clearRenameRequest: clearCloseTabRequest } = useRenameRequest(selectedMachineId, selectedPaneId);
  const hostedSignIn = useHostedSignIn();
  // where Add a PC leads on a phone: a PC reached through the hosted app (in a browser or in the phone app, which opens
  // it there) goes to the hosted app's Add a PC, one the phone app opened by its address to the app's own screens
  const addPcTo = addPcExit({ nativeApp: inNativeApp(), relayShell: shellMode() === "relay", pathname: window.location.pathname });
  const paneActionsRef = useRef<PaneActions | null>(null);
  const paneLocked = usePaneLocked(selectedMachineId);
  const { filesOpen, setFilesOpen, filesDocked, filesCovered, revealFiles, viewing, openFile, closeFile, leaveFile, restoreFile, fileFromPop, forgetLeftFiles, diffViewing, openDiff, closeDiff, releaseDiff, presentation, fileDocked, webPage, closeWebPage, openWebPage, openDiffFile, reportFileKind, toggleFilePresentation, viewFile, canReopenPanel, reopenClosedPanel, hideFile } = useFilePanels({ settings, filePanelAvailable, selectedPaneId, selectedMachineId });
  // a diff's line notes go to its own pane: none while this window only watches that pane
  const diffPaneObserving = usePaneObserving(diffViewing?.paneId ? paneStorageId(diffViewing.machineId, diffViewing.paneId) : null);
  const { settingsOpen, setSettingsOpen, settingsLinkPage, setSettingsLinkPage, settingsLinkSection, setSettingsLinkSection, settingsPage, settingsSection, setSettingsSection, closeSettings, closeSettingsForLanding, onSettingsPage } = useSettingsDialog(initialLink);
  const { queueSnapshot, setQueueSnapshot, queueOpen, setQueueOpen, queueSupported } = useAgentQueue(locked, health ? health.agent_queue === true : null);
  const { newSessionOpen, setNewSessionOpen, newPrefill, setNewPrefill, newFields, setNewFields, pendingCreate, newSessionPending, newTab, setNewTab, sessionHistory, setSessionHistory, worktreeFor, setWorktreeFor } = useNewSessionState({ initialLink, watching: auth?.role === "watch" });
  const [continueInTarget, setContinueInTarget] = useState<ContinueInTarget | null>(null);
  const continuesByMachine = useContinuesByMachine(machines, viewOnly);
  useEffect(() => { if (continueInTarget && viewOnly(continueInTarget.machineId)) setContinueInTarget(null); }, [continueInTarget, auth?.role, machines]);
  const { connected, setConnected, connectedBefore, setConnectedBefore, paneLost, outputStopped, setOutputStopped, reportedBy, setReportedBy } = useConnectionChip();
  const { notifications, setNotifications, pushOn, setPushOn, pushOnRef } = useNotificationState();
  const { receive: receivePreferences, saveError: settingsSaveError, paused: settingsSavePaused, retrying: settingsSaveRetrying, retry: retrySettingsSave, resubscribed: preferencesResubscribed, disconnected: preferencesDisconnected, closed: preferencesClosed, known: sharedSettingsKnown } = usePreferencesSync(locked === false);
  const tabLabelWatching = auth?.role === "watch";
  // a file is edited only from a browser that drives this PC, as the server checks too (apps/host/services/files/file-edit.ts)
  const fileEditable = auth?.role === "drive" && auth.via !== "portal" && auth.via !== "open";
  useEffect(() => {
    setTabLabelLearning(settings.autoTabNames, tabLabelWatching);
    const settle = (): void => settleTabLabels(machines);
    settle();
    return subscribeTabLabels(settle);
  }, [machines, settings.autoTabNames, tabLabelWatching]);
  const receivePreferencesRef = useRef(receivePreferences); receivePreferencesRef.current = receivePreferences;
  const preferencesResubscribedRef = useRef(preferencesResubscribed); preferencesResubscribedRef.current = preferencesResubscribed;
  const preferencesDisconnectedRef = useRef(preferencesDisconnected); preferencesDisconnectedRef.current = preferencesDisconnected;
  const preferencesClosedRef = useRef(preferencesClosed); preferencesClosedRef.current = preferencesClosed;
  const { lockedRef } = useLockedRef({ locked });
  const { statusRef, turnStartRef, lastTurnRef, alertSoundRef } = useAlertRefs({ settings });
  const followFocusRef = useRef(settings.followHerdrFocus);
  followFocusRef.current = settings.followHerdrFocus;
  const { refetchTimer } = useRefetchTimer();
  const snapshotRef = useRef<typeof snapshot>(null);
  snapshotRef.current = snapshot;

  const loadHealth = useCallback(async () => {
    await Promise.all([readBridgeHealth(), readLocalHealth()]);
  }, []);
  usePairFromAddress({ locked, pairCode, auth, consumePairCode, onPaired, loadHealth });
  const { ledger, recovery, reorderCoordinator, load, afterTabCreate, scheduleRefetch, onRosterStream, rosterConnection } = useRosterLoader({ locked, healthFailing: localFreshness === "unknown" || localFreshness === "unavailable", rosterIn, setMachines, setMachineRosterLoaded, setError, setCarrierLost, setLocked, loadHealth, lockedRef, refetchTimer });

  const { dropIn, chime, onRoster, onPaneStatus, onPaneExited, onTerminalsLost } = useAlertSignals({ settings, selectionRef, drawerOpenRef: inbox.coveredRef, splitRef, splitShownRef, machinesRef, alertsRef, alertsOnRef, pushOnRef, statusRef, turnStartRef, lastTurnRef, alertSoundRef });

  // herdr moved a pane under a new ID, from anywhere (the server's pane-moved): followPaneMove below, called at the event
  useRosterEvents({ onAgentQueue: setQueueSnapshot, onPaneMoved: (machineId, from, to) => followPaneMove(machineId, from, to), machineSessions, locked, onRosterStream, receivePreferencesRef, ledger, recovery, onRoster, reorderCoordinator, setMachines, rosterIn, setMachineRosterLoaded, machinesRef, onPaneStatus, onPaneExited, onTerminalsLost, followFocusRef, selectionRef, splitShownRef, splitRef, pendingLink, selectionHint, setSelectedPaneId, setNotificationViewTarget, setTerminalPeek, setAutoSelected, scheduleRefetch, preferencesResubscribedRef, preferencesDisconnectedRef, preferencesClosedRef, dropIn, chime, setPairedNotices, setRelayPairings, setRemotePairings, setRemovedNotices, setPendingKeys, getTakeNotificationTargetRef: () => takeNotificationTargetRef });

  const handleServerMessage = useServerMessageHandler(setOutputStopped);

  const { enableNotifications, disableNotifications, repairNotifications } = useNotificationSwitch({ updateSettings, locked, notifications, setNotifications, alerts, alertsRef, alertsOn, setPushOn });
  const localSnapshot = machines.find((machine) => machine.id === "local")?.snapshot ?? null;
  const setupGuide = useSetupGuide({
    enabled: locked === false,
    workspaces: machineRosterLoaded && localSnapshot !== null ? localSnapshot.workspaces.length : null,
    // undefined holds the decision until the access facts and this device's role are in: a failed read decides nothing
    pairingGate: security.state === "loading" || security.state === "error" || auth === null ? undefined : security.state === "known" ? security.summary.pairing_gate : null,
    watching: auth?.role === "watch",
    showUsage: settings.showUsage,
  });
  const guideShown = setupGuide.guide !== null && !setupGuide.paused;
  const rowFacts = setupGuide.guide === null && auth?.role !== "watch" && localSnapshot !== null;
  const rowStore = browserStorage();
  const rowOn = rowFacts && rowStore !== null && setupRowState(rowStore) === "on";
  const otherDevicePaired = useOtherDevice(rowOn, [...pairedNotices, ...removedNotices].map((notice) => notice.event_id).join(" "), true);
  const alertsHealth = usePushHealth();
  const rowAlerts = alertsSurfaces(alertsHere({ alertsOn, notifications, desktop: desktopUpdateBridge() !== null, pushSupported: pushSupported(), pushOn, push: { checked: alertsHealth.checked, problem: alertsHealth.health.problem, delivered: alertsHealth.delivered }, confirmed: confirmation(registeredPushEndpoint()) })).row;
  const setupRow = rowOn && otherDevicePaired !== undefined && rowAlerts !== "wait"
    ? <SetupProgressRow facts={{ workspace: localSnapshot.workspaces.length > 0, phone: otherDevicePaired !== null, alerts: rowAlerts === "done" }} actions={{
      workspace: () => actions.openNewSession(),
      // Add a connection on the Ovis relay tab, which needs no Tailscale; Tailscale only when picked there
      phone: () => { askAddConnection("relay"); setSettingsLinkPage("environments"); setSettingsOpen(true); },
      // the guide's alerts step's own call; a browser that refused says why in Settings → Alerts
      alerts: () => { void enableNotifications().then((result) => { if (alertsFailed(result, desktopUpdateBridge() !== null)) { setSettingsLinkPage("alerts"); setSettingsOpen(true); } }); },
    }} />
    : null;
  const desktopPcMode = desktop ? desktopDrive || (locked === false && auth?.role !== "watch" ? "links" : false) : undefined;
  const inMode = inboxMode.on && !guideShown;
  const pcSettingsShown = settingsOpen && settingsPage === "environments";
  // the sign stream belongs to the window, not the sidebar that Inbox can unmount
  const pcListShown = pcSettingsShown || (!inMode && (wideScreen ? !sidebarCollapsed : drawerOpen));
  inboxMode.drawerBlocked.current = inMode;
  // where App's ways into the inbox read the activity that places the open pane's row (RosterActivity)
  const activityRef = useRef<SidebarActivity | null>(null);
  const { leave: leaveModeShell } = inboxMode;
  const { enterInbox: enterInboxShell, returnTo } = useInboxShell({ inMode, shown: inbox.shown, show: inbox.show,
    open: () => {
      if (selectedPaneId === null) return;
      activateSlotOf({ machineId: selectedMachineId, paneId: selectedPaneId });
      selectTarget(selectedMachineId, selectedPaneId, "chat");
    }, enter: inboxMode.enter, setDrawerOpen, hideFile, selectedPaneId, linkLanded, wide: wideScreen,
    here: () => {
      if (selectedPaneId === null || !linkLanded) return null;
      const layout = snapshot?.layouts.find((item) => item.tab_id === selectedPane?.tab_id) ?? null;
      const cells = layout ? layoutCells(layout).map((cell) => cell.paneId) : [selectedPaneId];
      const activity = activityRef.current;
      return wayInOpensThread({
        hasRow: activity !== null && inboxOrder(sidebarMachines, activity).some((row) => row.machine.id === selectedMachineId && row.entry.pane.pane_id === selectedPaneId),
        view, peek: terminalPeek !== null && terminalPeek.machineId === selectedMachineId && terminalPeek.paneId === selectedPaneId,
        drawnPanes: soloPane(layout, cells, selectedPaneId, !wideScreen) === null ? cells.length : 1, splitShown: splitOn,
      }) ? sidebarPinKey(selectedMachineId, selectedPaneId) : null;
    },
    thread: inMode && !inbox.shown && selectedPaneId !== null && linkLanded ? sidebarPinKey(selectedMachineId, selectedPaneId) : null,
    focusInput: () => paneControls.current?.focusInput() });
  const modeOffered = !guideShown;
  // the sidebar's foot, with its Inbox beside the gear, is on screen: More need not offer the way in too
  const footShown = modeOffered && wideScreen && !sidebarCollapsed && !inMode;
  // a phone's open drawer: the header's toggle is the Ovis mark, and its title the PC and workspace
  const drawerHead = !wideScreen && drawerOpen && !inMode;
  const { enter: enterInbox, leave: leaveMode } = useCountedInboxWays(enterInboxShell, leaveModeShell);
  useShownCount("inbox", modeOffered, LOCAL_MACHINE);


  const unlock = useCallback(() => {
    setLocked(false);
    void loadHealth();
    void load();
  }, [load, loadHealth]);

  // pasting the auth link into an already-open tab is a fragment-only navigation:
  // no reload happens, so the boot consumer never re-runs. Watch for the arrival
  // of the fragment instead; a wrong token just leaves the gate as it is.
  useEffect(() => {
    const onHashChange = (): void => {
      const linkToken = takeAuthTokenFromUrl();
      if (linkToken === null) return;
      void authenticate(linkToken)
        .then(unlock)
        .catch(() => undefined);
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [unlock]);

  const lock = useCallback(async () => {
    setDrawerOpen(false);
    clearPendingKeys();
    // before signOut: the unsubscribe call needs the cookie, and a locked device must stop
    // receiving pane titles
    await removePushSubscription().catch(() => undefined);
    setPushOn(false);
    resetPushHealth();
    let reload = false;
    try {
      ({ reload } = await endSignIn(auth?.via));
    } catch {
      throw new Error(t("Could not sign out. Try again."));
    } finally {
      // The response may have been lost after the cookie was cleared.
      if (!reload) await loadHealth();
    }
    if (reload) window.location.reload();
  }, [auth?.via, clearPendingKeys, loadHealth, t]);

  const { selectedMachineRef, selectTarget, selectTargetRef, picks } = useSelectTarget({ selectedMachineId, setConnected, setConnectedBefore, setSelectedMachineId, setSelectedPaneId, setAutoSelected, setDrawerOpen, setOutputStopped, setNotificationViewTarget, setTerminalPeek, pendingLink, pendingFile, setLinkLanded, selectionHint, selectionSince, rosterSeq, snapshot, selectedMachine, selectedPaneId, setHeaderNote, linkTick, movingPanes, onPick: (paneId) => { setupGuide.stepAside(); if (paneId !== null) inbox.leave(); },
    onLinkMiss: () => { if (inbox.enabled) inbox.show(); } });

  const { selectPane } = useSelectPane({ pendingLink, pendingFile, setLinkLanded, selectionHint, selectedPaneId, setSelectedPaneId, setNotificationViewTarget, setTerminalPeek, setAutoSelected, setDrawerOpen, setHeaderNote, onPick: (id, leaves) => {
    if (fapOpenRef.current) closeFapSurface();
    if (leaves) startPaneTiming(paneStorageId(selectedMachineId, id));
    picks.current += 1; setupGuide.stepAside(); inbox.leave();
  } });

  const layoutRefused = useLayoutRefused(setLayoutNotice, t);
  const moveRefused = useMoveRefused(setLayoutNotice, t);
  const swapPanes = (dragged: SplitTarget, targetPaneId: string): void => {
    void swapPaneWith(dragged.paneId, targetPaneId, dragged.machineId).then((swap) => {
      if (!swap.changed) {
        const reason = swap.reason === "cross_tab" ? t("The panes are in different tabs.")
          : swap.reason === "same_pane" ? t("Choose two different panes.")
          : swap.reason === "not_found" ? t("A pane is no longer available.")
          : swap.reason === "no_neighbor" ? t("There is no pane on that side.")
          : t("The pane swap could not be completed. Try again.");
        setLayoutNotice(t("Pane swap was refused: {reason}", { reason }));
      }
      void load();
    }).catch((err) => layoutRefused("pane swap failed", err));
  };
  const movePanes = (dragged: SplitTarget, targetPaneId: string, side: PaneDirection): void => {
    void movePaneBeside(dragged.paneId, targetPaneId, side, dragged.machineId).then((move) => {
      const notice = paneMoveNotice(move, side, t);
      if (notice !== null) setLayoutNotice(notice);
      void load();
    }).catch((err: unknown) => { moveRefused(err); void load(); });
  };

  // Nothing is sent: held text waits for its Send or Discard
  const followPaneMove = (machineId: string, from: string, to: string): void => {
    if (from === to) return;
    carryMovedPane(machineId, from, to);
    if (lastViewedPane("pc", machineId, machineId) === from) rememberViewedPane("pc", machineId, machineId, to);
    updateSettings(({ lockedAgents, agentGroupOf }) => ({
      lockedAgents: [...movedSidebarPins(lockedAgents, machineId, from, to)],
      agentGroupOf: { ...movedAgentGroup(agentGroupOf, machineId, from, to) },
    }));
    const view = movedView(selectionRef.current, splitRef.current, machineId, from, to);
    if (view.split !== null) setSplit(view.split);
    if (view.selection === null) return;
    const listed = inbox.shownRef.current;
    // the shown pane moved, not picked: its note stays, and an open inbox thread keeps its view
    selectTargetRef.current(machineId, view.selection, keptMoveView(notificationViewTargetRef.current, machineId, from), true);
    if (listed) inbox.show();
  };
  const { takeNotificationTargetRef } = useNotificationTargets({ machinesRef, selectTargetRef, selectionHint, pendingLink, pendingFile, setLinkLanded, linkSince, rosterSeq, setLinkTick, load, onLinkWait: () => inbox.leave(), onLanding: closeSettingsForLanding });


  const { selectedPane } = useSelectedPane({ store, selectedMachineId, snapshot, selectedPaneId });
  useScreenWakeLock(settings.keepScreenOn && locked === false && selectedPane !== null && !inbox.shown);
  const { selectedWorkspace, presentedPaneId } = useSelectedLayout({ selectedPane, snapshot, drawerOpen: drawerOpen || inbox.shown, selectedMachineId, selectedPaneId, setSelectedPaneId, setAutoSelected });
  const tabStripMounted = selectedPane !== null && selectedWorkspace !== null;
  const targetHerdr = selectedMachineId === "local" ? health?.herdr : selectedMachine?.herdr;
  const appLayout = appLayoutOf(targetHerdr);
  const herdrOn = (machineId: string) => machineId === "local" ? health?.herdr : machines.find((machine) => machine.id === machineId)?.herdr;
  const appLayoutOn = (machineId: string) => appLayoutOf(herdrOn(machineId));
  const shownHerdr = selectedMachineId === "local" ? shownHealth?.herdr : targetHerdr;
  const shownTerminal = machineSessions.peek(selectedMachineId)?.socket;
  const picturesByDefault = shownTerminal?.hasTerminalHistory() === true
    || (shownTerminal?.featuresListed() !== true && shownHerdr?.runtime === "herdr-core" && shownHerdr.terminal_attach !== false);
  const selectedTitle = selectedPane ? displayPaneTitle(selectedPane) : null;
  const tabPanelLabel = paneTabPanelLabel(snapshot, selectedPane, t);
  const selectedAgent = selectedPane?.agent ?? null;
  // a herdr not heard from yet (or a server that predates the flag) counts as attach-capable; a failed
  // health read keeps this PC's last answer (lib/healthPresentation.ts)
  const terminalAttach = targetHerdr?.terminal_attach !== false || targetHerdr?.terminal_mirror === true;
  const attachOn = (machineId: string): boolean => { const herdr = herdrOn(machineId); return herdr?.terminal_attach !== false || herdr?.terminal_mirror === true; };

  const { lenses, view, pressPane } = usePaneLens({ settings, selectedPaneId, selectedMachineId, selectedPane, selectedAgent, terminalAttach, attachOn, notificationViewTarget, setNotificationViewTarget, lens, setLens, viewPicks, terminalPeek, setTerminalPeek });
  const selectedSearchable = selectedPane !== null && terminalPeek === null && searchable(selectedMachineId, selectedPane, view);

  const contentKey = paneContentKey(selectedMachine, selectedPane, view);
  const { dialogCover, webDialogCover, contentReady } = usePaneCoverage({ contentKey });
  // a page load that showed the sign-in screen first would count the time spent on it
  const lockedOnce = useRef(false);
  useEffect(() => {
    if (locked === true) lockedOnce.current = true;
    else if (locked === false && !lockedOnce.current) firstScreenPaint(() => document.querySelector(".app-header.is-zoned") !== null);
  }, [locked]);
  useEffect(() => {
    if (selectedPaneId !== null && contentReady && !dialogCover && !drawerOpen)
      finishPaneTiming(paneStorageId(selectedMachineId, selectedPaneId), () => paneContentPresented(contentKey) && !paneCovered());
  }, [contentKey, contentReady, dialogCover, drawerOpen, selectedMachineId, selectedPaneId]);
  const panePresence = useCallback((): PanePresence => !(locked === false && linkLanded && pendingFile.current === null && pendingCreate.current === null
    && !drawerOpen && !settingsOpen && !newSessionOpen && !fapOpen && !queueOpen && !continueInTarget
    && !(filesOpen && !filesDocked) && !machineDialog && !paletteOpen && !diffViewing && !(viewing && !fileDocked)
    && !dialogCover && !paneCovered() && !inbox.shown) ? "covered"
    : contentReady && paneContentPresented(contentKey) ? "front" : "loading",
  [locked, linkLanded, inbox.shown, drawerOpen, settingsOpen, newSessionOpen, fapOpen, queueOpen, continueInTarget, filesOpen, filesDocked, machineDialog, paletteOpen, diffViewing, viewing, fileDocked, dialogCover, contentReady, contentKey]);
  const agentOf = (machineId: string, paneId: string) => machines.find((machine) => machine.id === machineId)?.snapshot?.panes.find((pane) => pane.pane_id === paneId)?.agent;
  const { pickView, setView } = usePaneViewPicks({ setViewPicks, setNotificationViewTarget, setTerminalPeek, setLens, setAutoSelected, selectedPaneId, selectedMachineId, view, agentOf });
  const { unsentFor, openUnsent, closeUnsent, recover } = useUnsentRecovery({ selectedMachineId, selectedPaneId, setView, pickView });
  useShownCount("view_switch_header", selectedPane !== null && !inbox.shown, selectedMachineId);
  usePhoneSheetBack(() => endPeek(), terminalPeek !== null, true);

  const { splitOn, others, shownSlots, rects, follows, activateSlot, activateSlotOf, closeSlot, selectInSlot, dockSide, splitDragOn, paneDragOver, paneDragLeave, paneDrop, dividers, resizeDivider, gridPreview } = useSplitLayout({ machines, split, wideScreen, selectedPaneId, selectedPane, selectedMachineId, splitShownRef, health, machineRosterLoaded, endSplit, otherRecheck, otherRosterTick, setSplit, soloSlot, setConnected, setConnectedBefore, setSelectedMachineId, setSelectedPaneId, setAutoSelected, setOutputStopped, setHeaderNote, splitRef, selectPane, paneAreaRef, gridDrop, gridDropRef, clearDropPreview, tabDrag, showGridDrop, hideDropTarget, setPaneDragging, movingPanes, draggedPaneRef, markSwap, markMove, swapPanes, movePanes, followPaneMove, arrangeRefused: (machineId) => !appLayoutOn(machineId).arrange, threadDrawn: inMode && !inbox.shown });

  usePhoneSheetBack(() => { if (newSessionPending.current) return false; closeNewSession(); }, newSessionOpen && inbox.shown);
  useAddressBar({ inbox, mode: { on: inMode, lands: inboxMode.at }, newSessionOpen, newSessionMachineId, selectedPane, selectedPaneId, selectedWorkspace, viewing, selectedMachineId, leaveFile, restoreFile, fileFromPop, forgetLeftFiles, locked, machines, snapshot, linkLanded, view, settingsOpen, settingsPage, settingsLinkPage, settingsLinkSection, wideScreen, sidebarCollapsed, newTab, newFields, autoSelected, pendingFile, selectedMachine, openFile, machinesRef, selectTargetRef, pendingLink, setLinkLanded, linkSince, rosterSeq, setNewSessionOpen, pendingCreate, newSessionPending, setHeaderNote, selectionRef, onPopSearch: handleFapPop });


  const { bell, alertsOffDot } = alertsBell({ t, alertsOn, notifications, pushOn, enableNotifications, disableNotifications });
  // a page the phone app restored whose reload waits for the person (RestoreNotice): while it is not connected it says
  // so as stopped output does, never that it is reconnecting
  const restoreHeld = useRestoreHeld() > 0;
  const waitsForPerson = outputStopped || (restoreHeld && !connected);
  const headerConnection = useHeaderConnection({ scope: `${split ? split.active : soloSlot}:${selectedMachineId}`, reportedBy, connected, connectedBefore, outputStopped: waitsForPerson });
  // a reconnect the header does not name yet (its first second) shows the connection as it was: nothing flashes
  const chipConnected = connected || (connectedBefore && !waitsForPerson && headerConnection === null);
  const connWord = t(chipConnected ? "live" : waitsForPerson ? "disconnected" : connectedBefore ? "reconnecting" : "connecting");
  const session = useSessionStats(selectedMachineId, selectedPane?.pane_id ?? null);
  const sessionLines = session === null ? null : sessionMenuLines(session);
  const sessionShort = session === null ? [] : [workedWords(session), sizeWords(session)].filter((part) => part !== null);
  const tabPlace = snapshot ? tabPosition(snapshot, selectedPaneId) : null;
  const position = tabPlace && { ...tabPlace, words: t("Tab {index} of {count}", { index: tabPlace.index, count: tabPlace.count }) };

  const handleInboxClosed = (machineId: string, paneId: string): void => {
    void load();
    if (terminalPeek?.machineId === machineId && terminalPeek.paneId === paneId) setTerminalPeek(null);
    if (diffViewing?.machineId === machineId && diffViewing.paneId === paneId) releaseDiff();
    if (unsentFor?.machineId === machineId && unsentFor.pane.pane_id === paneId) closeUnsent();
    if (selectedMachineId === machineId && selectedPaneId === paneId) {
      setFilesOpen(false);
      inbox.show();
    }
  };
  const threadClose = useInboxThreadClose({
    machines,
    inMode,
    inboxShown: inbox.shown,
    guideShown,
    watching: auth?.role === "watch",
    selectedMachineId,
    selectedMachine,
    selectedPane,
    labelFor: (machineId, pane) => threadDisplayName(machines, machineId, pane, activityRef.current ?? undefined),
    onClosed: handleInboxClosed,
  });
  const inboxModeAction = useMemo(() => modeOffered ? { on: inMode, go: inMode ? leaveMode : enterInbox } : null, [modeOffered, inMode, leaveMode, enterInbox]);
  const actions = useAppActions({
    selectPane, snapshotRef, selectedPaneId, selectedMachineId, selectedPane, reorderCoordinator, load, afterTabCreate, settings, updateSettings, resolvedTheme, setView, view,
    terminalPeek, endPeek, setDrawerOpen, setSidebarCollapsed, openSidebarFilter, paneControls, paneActionsRef, setNewSessionMachineId, setNewTab, setNewSessionOpen,
    setSessionHistory, setWorktreeFor, tabStripMounted, appLayout, requestRename, requestCloseTab, selectionRef, movingPanes, selectTarget, selectTargetRef, picks,
    machinesRef, followPaneMove, moveRefused, layoutRefused, openPalette, lenses, setFindRequest, setSettingsSection, setSettingsOpen, setUpdateRemote, addPcFocusReturn,
    setAddPcPreset, setMachineDialog, auth, canSignOut, lock, bell, enableNotifications, revealFiles, canReopenPanel, reopenClosedPanel, openWebPage, selectedSearchable,
    requestSearch, split, soloSlot, guideShown, paneLocked, inbox, inMode, drawerBlocked: inboxMode.drawerBlocked, inboxMode: inboxModeAction, queueSupported, setQueueOpen, threadClose
  });

  useShortcuts(actions, locked === false);
  const herdrPrefixWaiting = useHerdrPrefixKeys(actions, locked === false, setLayoutNotice);

  useMachineGone({ machines, pendingLink, pendingFile, pendingCreate, selectedMachineRef, linkSince, selectionSince, rosterSeq, setLinkLanded, setHeaderNote, selectTargetRef, rosterTick, linkTick });
  const sidebarMachines = useShownMachines({ machines, selectedMachineRef, selectTargetRef, picks, restored: !linkSelects(initialLink) });
  const singlePcLogoutWarning = sidebarMachines.length === 1 ? machineLogoutWarning(selectedMachine) : undefined;
  const pcSwitch = (name: string, className: string): ReactNode => <HeaderPcSwitch name={name} className={className} machines={sidebarMachines} listed={machines} selectedMachineId={selectedMachineId} logoutWarning={singlePcLogoutWarning} onPick={(machineId, paneId) => { if (fapOpenRef.current) closeFapSurface(); if (paneId !== null) activateSlotOf({ machineId, paneId }); selectTarget(machineId, paneId); }} />;
  // a lost carrier is told beside the PC's own row; with no such row drawn (none read yet, hidden here, the inbox
  // shown in the sidebar's place, or the sidebar switch's Agents alone) the list says it
  const listError = error ?? (carrierLost !== null && (inMode || shownSidebarLists(settings) === "agents" || !sidebarMachines.some((machine) => machine.id === "local")) ? t("Can't reach the PC. Check your connection, then try again.") : null);

  const [createTick, setCreateTick] = useState(0);
  useEffect(() => {
    const linked = pendingCreate.current;
    if (linked === null || !linkLanded || machines.length === 0 || newSessionOpen) return;
    if (linked.kind === "tab" && !selectedPane) return;
    pendingCreate.current = null;
    const fields = { cwd: linked.cwd, name: linked.name, agent: linked.agent };
    setNewPrefill(fields);
    setNewFields(fields);
    if (linked.kind === "tab") actions.openNewTab({ machineId: selectedMachineId, workspaceId: selectedPane!.workspace_id });
    else { setNewSessionMachineId(selectedMachineId); setNewTab(null); setNewSessionOpen(true); }
  }, [linkLanded, machines.length, newSessionOpen, selectedPane, selectedMachineId, actions, createTick]);
  useEffect(() => {
    const onPop = (): void => setCreateTick((tick) => tick + 1);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const { closeNewSession, closeSessionHistory, recentResumes, rememberResume, sessionHistoryWorkspace } = useSessionHistoryList({ machines, sessionHistory, setSessionHistory, setNewSessionOpen, setNewPrefill, setNewFields });

  const keyboardLikely = useMediaQuery("(hover: hover) and (pointer: fine)");
  const paletteKeys = keyboardLikely ? formatKeys(shortcutDisplayKeys("palette", settings.shortcutOverrides)).join("+") : "";
  const shortcutTitle = (label: string, id: "palette" | "toggle-sidebar" | "toggle-view" | "settings"): string => {
    const keys = formatKeys(shortcutDisplayKeys(id, settings.shortcutOverrides));
    return keys.length === 0 ? label : `${label} (${keys.join("+")})`;
  };
  const isSheetWidth = useMediaQuery(SHEET_QUERY);
  // a phone's open drawer is a dialog over the pane (G-003): Tab stays in it, the pane column is inert under it, Escape
  // closes it and the focus goes back to the toggle that opened it (lib/headerSessions.ts useDrawerDialog)
  // only once the shell is drawn: a drawer a link opens behind the access gate takes its focus when it mounts
  const drawerModal = locked === false && drawerOpen && !wideScreen;
  const { ref: drawerRef } = useDrawerDialog(drawerModal, setDrawerOpen, [peekSidebarRef]);
  usePhoneSheetBack(() => setDrawerOpen(false), drawerModal, true);
  const { tabsInHeader, sheet: tabSheet, toggle: toggleTabSheet, close: closeTabSheet } = useTabSheet(selectedPane !== null && !guideShown && !inbox.shown && !inMode ? JSON.stringify([selectedMachineId, selectedPane.workspace_id]) : null);
  const cramped = useMediaQuery(CRAMPED_QUERY);
  const classicStripInHeader = (wideScreen ? !splitOn && !tabsInHeader : tabsInHeader) && !guideShown && snapshot !== null && selectedPane !== null && selectedWorkspace !== null;
  // from 769px a lone pane's tab strip sits in the header beside More: More lists the pane's actions and the pane draws no ⋯ of its own
  const paneHeadInMore = wideScreen && classicStripInHeader && !inMode && selectedPane !== null
    && rosterPanes(snapshot?.panes.filter((item) => item.tab_id === selectedPane.tab_id) ?? []).length === 1;
  const paneMenuInMore = selectedPane !== null
    && (paneHeadInMore || tabRowHidden(cramped, snapshot?.tabs.filter((tab) => tab.workspace_id === selectedPane.workspace_id).length ?? 0, tabsInHeader || inMode));
  const moreMenu = useMoreMenu(selectedPane ? paneStorageId(selectedMachineId, selectedPane.pane_id) : null, paneMenuInMore, isSheetWidth);
  const { more, toggleMore, closeMore, group: moreGroup, openGroup: openMoreGroup, closeGroup: closeMoreGroup, paneActionsInMore } = moreMenu;
  const currentTabInMore = paneActionsInMore && selectedPane ? snapshot?.tabs.find((tab) => tab.tab_id === selectedPane.tab_id) : undefined;
  const currentTabPlace = currentTabInMore && snapshot ? snapshot.tabs.filter((tab) => tab.workspace_id === selectedPane!.workspace_id).indexOf(currentTabInMore) + 1 : 1;
  const currentTabName = currentTabInMore ? (customTabLabel(currentTabInMore, currentTabPlace) ?? tabLabel(currentTabInMore, t, currentTabPlace)) : null;
  const paneRowItems = paneActionsInMore && selectedPane ? paneActionsRef.current?.(selectedPane, { includeTabRow: true }) ?? [] : [];
  const paneMoreItems = !selectedPane ? [] : withoutTabTwins(paneRowItems, paneRowItems, rosterPanes(snapshot?.panes.filter((item) => item.tab_id === selectedPane.tab_id) ?? []).length === 1).map((item, index): RowMenuItem => ({
    ...item, divider: index === 0 || item.divider,
    ...(item.id === "rename-tab" && currentTabName ? { hint: currentTabName, title: `${item.label} · ${currentTabName}` } : {}),
    run: () => {
      const fresh = paneActionsRef.current?.(selectedPane, { includeTabRow: true }).find((action) => action.id === item.id);
      if (fresh && !fresh.disabled) fresh.run();
    },
  }));
  const moreBase = alertsOffDot ? t("More · alerts are off") : t("More");
  const findInTerminal: RowMenuItem[] = selectedPane && !selectedPane.restore_error ? [{ id: "find", label: t("Find in terminal"), icon: Search, run: actions.openFind }] : [];
  const findGroup = [...findInTerminal, ...paneMoreItems.filter((item) => item.id === "search-conversation")].map((item) => ({ ...item, divider: false }));
  const paneGroup = paneMoreItems.filter((item) => item.id !== "search-conversation" && !item.id.startsWith("pane:"));
  const foldFind = isSheetWidth && findGroup.length > 1;
  const foldPane = isSheetWidth && paneGroup.length > 1;
  const groupItems = openGroupItems(moreGroup?.kind ?? null, isSheetWidth, findGroup, paneGroup);
  useGroupClosedWhenEmpty(moreMenu, groupItems.length === 0);
  const inboxWide = inMode && wideScreen;
  const threadDrawn = inMode && !inbox.shown;
  const moreOnList = inbox.shown;
  // More's count: in an inbox mode thread the sessions waiting other than that thread's
  const moreWaitingOf = ({ waiting, elsewhere }: SessionSummary): number => inMode && !inbox.shown && selectedPaneId !== null ? elsewhere ?? waiting : waiting;
  const moreItems = (summary: SessionSummary): RowMenuItem[] => { const { openNext } = summary; const waiting = moreWaitingOf(summary); return [
    // a phone's way to another PC (relay step 1): the hosted app's Add a PC, or the phone app's own screens
    // on a phone only, as the approved flow draws it: a desktop adds a PC from Settings → Devices and PCs
    ...[addPcMoreItem(addPcTo, isSheetWidth)].filter((item) => item !== null),
    ...(waiting > 0 && openNext !== null ? [{ id: "next-waiting", label: t("Open the next session waiting for you"), hint: String(waiting), icon: CircleHelp, run: openNext }] : []),
    { id: "palette", label: t("Search panes and actions"), icon: Search, ...(paletteKeys ? { hint: paletteKeys } : {}), run: () => openPalette() },
    ...(foldFind && more ? [{ id: "find-group", label: t("Find…"), icon: TextSearch, run: () => openMoreGroup("find", more.anchor) }] : findInTerminal),
    ...(selectedPane && (!wideScreen || inMode) ? [{ id: "files", label: t("Browse files"), icon: FolderOpen, run: moreFilesRun(actions.counted, () => setFilesOpen(true)) }] : []),
    { id: "copy-link", label: t("Copy link"), icon: Link, run: () => void copyText(window.location.href).then((ok) => { if (ok) setHeaderNote("copied"); }) },
    { id: "alerts", label: t("Alerts"), hint: bell.state, checked: bell.on, title: bell.title, icon: Bell, run: () => void bell.run() },
    ...paneMoreItems.filter((item) => !(foldFind && item.id === "search-conversation") && (!foldPane || item.id.startsWith("pane:")))
      .map((item, index) => index === 0 ? { ...item, divider: true } : item),
    ...(foldPane && more ? [{ id: "pane-group", label: t("Pane and tab…"), icon: PanelsTopLeft, divider: true, run: () => openMoreGroup("pane", more.anchor) }] : []),
    ...(actions.openQueue ? [{ id: "agent-queue", label: t("Agent Queue"), ...(queueBadgeCounts(queueSnapshot).active > 0 ? { hint: String(queueBadgeCounts(queueSnapshot).active) } : {}), icon: ListOrdered, divider: true, run: actions.openQueue }] : []),
    ...(modeOffered && !footShown ? [{ id: "enter-inbox", label: t("Open agent inbox"), icon: Inbox, divider: true, run: () => { actions.counted?.("inbox", "menu"); enterInbox(); } }] : []),
    // a phone's account and Sign out of the hosted app, last, as the overview's foot had it: a desktop has them in
    // Settings → Devices and PCs, which the account line opens
    ...(isSheetWidth ? hostedAccountItems(hostedSignIn, t, () => { setSettingsLinkPage("environments"); setSettingsLinkSection("account"); setSettingsOpen(true); }) : []),
  ]; };
  const { menu: inboxMoveMenu, setMenu: setInboxMoveMenu, destinations: inboxMoveDestinations, active: inboxMoveActive } = useInboxThreadMoveMenu({
    inMode,
    inboxShown: inbox.shown,
    guideShown,
    watching: auth?.role === "watch",
    machineConnected: selectedMachine?.state === "connected",
    moveOffered: appLayoutOn(selectedMachineId).move,
    snapshot,
    pane: selectedPane,
  }, selectedMachineId);
  const inboxContinueAgent = selectedPane?.agent ?? snapshot?.agents.find((entry) => entry.pane_id === selectedPane?.pane_id)?.agent ?? null;
  const inboxContinueOffered = canContinueInboxThread({
    inMode,
    inboxShown: inbox.shown,
    guideShown,
    watching: viewOnly(selectedMachineId),
    machineConnected: selectedMachine?.state === "connected",
    offers: continuesByMachine.get(selectedMachineId),
    agent: inboxContinueAgent,
  });
  const modeMoreItems = (summary: SessionSummary): RowMenuItem[] => {
    const all = moreItems(summary);
    const fromMore = (id: string): RowMenuItem[] => all.filter((item) => item.id === id);
    const modeThreadItems: RowMenuItem[] = buildModeThreadItems([
      ...(inboxWide ? [] : fromMore("next-waiting")), ...fromMore("find-group"), ...fromMore("find"),
      ...(foldFind ? [] : paneMoreItems.filter((item) => item.id === "search-conversation")),
      ...fromMore("files"), ...fromMore("copy-link"),
      ...paneMoreItems.filter((item) => item.id === "mirror-width" || item.id === "recover-unsent"),
      ...(inboxContinueOffered && selectedPane && inboxContinueAgent ? [{
        id: "continue-in",
        label: t("Continue in…"),
        icon: Forward,
        run: () => setContinueInTarget({
          machineId: selectedMachineId,
          workspaceId: selectedPane.workspace_id,
          paneId: selectedPane.pane_id,
          session: { agent: inboxContinueAgent, title: displayPaneTitle(selectedPane) || inboxContinueAgent, cwd: selectedPane.cwd ?? null },
        }),
      }] : []),
      ...(inboxMoveDestinations.length > 0 && more && selectedPane ? [{
        id: "move-workspace",
        label: t("Move to workspace"),
        icon: FolderInput,
        run: () => setInboxMoveMenu({ anchor: more.anchor, machineId: selectedMachineId, tabId: selectedPane.tab_id }),
      }] : []),
    ], threadClose.listed ? { label: t("Close pane"), run: threadClose.requestFromMenu, disabled: !threadClose.offered } : null);
    const modeLeadItems: RowMenuItem[] = [
      // a phone's way to another PC stays first in the inbox mode too
      ...fromMore("add-pc"),
      { id: "exit-inbox", label: t("Back to Ovis"), icon: PanelsTopLeft, glyph: <OvisMark />, run: leaveMode },
      ...fromMore("palette"),
    ];
    const modeEndItems: RowMenuItem[] = [
      ...fromMore("agent-queue").map((item) => ({ ...item, divider: false })),
      ...fromMore("alerts").map((item) => ({ ...item, divider: false })),
      { id: "settings", label: t("Settings"), icon: SettingsGlyph, divider: true, run: () => { actions.counted?.("settings", "menu"); actions.openSettings(); } },
      // the hosted app's account line and its Sign out, as More outside the mode ends (hostedAccountItems)
      ...fromMore("account"),
      ...fromMore("sign-out"),
    ];
    const modeAppItems: RowMenuItem[] = [...modeLeadItems, ...modeEndItems];
    return buildModeMoreItems(
      { inboxWide, inboxShown: inbox.shown, hasPane: selectedPane !== null },
      { palette: fromMore("palette"), lead: modeLeadItems, thread: modeThreadItems, end: modeEndItems, app: modeAppItems },
    );
  };

  const chatShown = !inbox.shown && showsChat(selectedPane, view);
  const tabTouchMenu = useMediaQuery("(pointer: coarse), (max-width: 768px)");
  const tabHoverMenu = useMediaQuery("(hover: hover) and (pointer: fine) and (min-width: 769px)");
  const tabMenuButton = tabTouchMenu || tabHoverMenu;
  const hasTabMenu = tabMenuButton && !guideShown && !threadDrawn && shownSlots.some((slot) => {
    const active = !splitOn || split!.active === slot;
    const other = active ? undefined : others.get(slot);
    if (!active && !other) return false;
    const slotSnapshot = other ? other.machine?.snapshot ?? null : snapshot;
    const pane = other ? other.pane : selectedPane;
    const workspace = other ? other.workspace : selectedWorkspace;
    if (!slotSnapshot || !pane || !workspace || (active && classicStripInHeader)) return false;
    const panes = rosterPanes(slotSnapshot.panes.filter((item) => item.workspace_id === workspace.workspace_id), pane.pane_id);
    if (panes.length === 0) return false;
    const tabs = slotSnapshot.tabs.filter((tab) => tab.workspace_id === workspace.workspace_id);
    return !tabRowHidden(cramped, tabs.length, tabsInHeader) && tabs.some((tab) => tab.tab_id === pane.tab_id);
  });
  const paneColumnRef = useRef<HTMLDivElement>(null);
  const [glassHeader, setGlassHeader] = useState(false);
  const unlocked = locked === false;
  useLayoutEffect(() => {
    if (!unlocked || wideScreen || !chatShown || guideShown) {
      setGlassHeader(false);
      return;
    }
    const check = (): boolean => {
      const column = paneColumnRef.current;
      const splitEl = paneAreaRef.current;
      if (!column || !splitEl || column.firstElementChild !== splitEl) return false;
      for (let slot = splitEl.firstElementChild; slot !== null; slot = slot.nextElementSibling) {
        if (slot.classList.contains("pane-slot") && slot.firstElementChild?.classList.contains("terminal-host")) return true;
      }
      return false;
    };
    const update = (): void => setGlassHeader(check());
    update();
    if (typeof MutationObserver === "undefined") return;
    const column = paneColumnRef.current;
    const splitEl = paneAreaRef.current;
    if (!column || !splitEl) return;
    let observedSlots: Element[] = [];
    const observer = new MutationObserver(() => {
      syncSlots();
      update();
    });
    const syncSlots = (): void => {
      const nextSlots: Element[] = [];
      for (let child = splitEl.firstElementChild; child !== null; child = child.nextElementSibling) {
        if (child.classList.contains("pane-slot")) nextSlots.push(child);
      }
      if (nextSlots.length === observedSlots.length && nextSlots.every((el, i) => el === observedSlots[i])) return;
      observer.disconnect();
      observer.observe(column, { childList: true });
      observer.observe(splitEl, { childList: true });
      for (const slot of nextSlots) observer.observe(slot, { childList: true });
      observedSlots = nextSlots;
    };
    observer.observe(column, { childList: true });
    observer.observe(splitEl, { childList: true });
    syncSlots();
    return () => observer.disconnect();
  }, [unlocked, wideScreen, chatShown, guideShown]);
  const preloadFiles = useCallback((): void => { void FilesDialog.preload().catch(() => undefined); }, []);
  const preloadSettings = useCallback((): void => { void SettingsDialog.preload().catch(() => undefined); }, []);
  const preloadSidebarSettings = useCallback((event: { target: EventTarget | null }): void => {
    if (event.target instanceof Element && event.target.closest(".sidebar-footer-settings") !== null) {
      preloadSettings();
    }
  }, [preloadSettings]);
  // From 769px with one pane in view the header is one row, a browser's tab strip: the workspace's tabs and +,
  // then the lens switch, Files and More (styles.css .header-tabs, THIRD_PARTY_NOTICES.md).
  const phoneTabRow = tabsInHeader && !inbox.shown && !inMode;
  const workspaceTabCount = selectedPane ? snapshot?.tabs.filter((tab) => tab.workspace_id === selectedPane.workspace_id).length ?? 0 : 0;
  const stripInHeader = classicStripInHeader && !inMode;
  // from 769px with a mouse the pane column ends in the Herdr app's status bar: where the pane is, its branch,
  // the connection.
  const statusBarShown = wideScreen && keyboardLikely && selectedPane !== null && !guideShown && !fapOpen && !inMode;
  // the agent link is always this PC's: its carrier is the local terminal socket, read live, not the selected pane's
  // chip (another PC's, or a reconnect grace) nor the last HTTP health read
  const fapHostConnected = (): boolean => machineSessions.peek(LOCAL_MACHINE)?.socket.connected === true;
  // one count per screen: the sidebar foot's Inbox badge while it shows (a phone's open drawer too), else More's dot or the status bar
  const showWaiting = !statusBarShown && !inboxWide && !footShown && !drawerModal;
  // More's header keeps only the path (the status bar's tooltip has it from 769px) and an omo goal
  const moreCrumbGoal = sessionLines?.goal ?? null;
  const openNewOn = (id: string): void => { setNewSessionMachineId(id); setNewTab(null); setNewSessionOpen(true); setDrawerOpen(false); };
  const paneSplit = splitOn && !threadDrawn;
  useShownCount("view_switch_pane", paneSplit, selectedMachineId);
  const listScreen = inMode && inbox.shown && !inboxWide;
  const tabRoom = inMode && !inboxWide && !inbox.shown && selectedPane !== null && !chatShown && !tabRowHidden(cramped, workspaceTabCount, tabsInHeader);

  if (locked === null) {
    // the auth state is unknown until /api/health or /api/session answers (ten seconds when
    // herdr is down): show the shell without the terminal, and so without a WebSocket,
    // instead of a blank page.
    if (inMode) return <InboxConnecting wide={inboxWide} sidebarWidth={sidebarWidth} />;
    return <AppStarting />;
  }
  if (locked) return <AccessGate reason={lockReason} initialCode={pairCode} consumePairCode={consumePairCode} pairingUnconfirmed={pairingUnconfirmed} onPaired={onPaired} onUnlocked={unlock} />;

  const listNote = herdrPrefixWaiting ? t("herdr prefix: press a key") : note;
  const openThread = (machineId: string, paneId: string): void => { activateSlotOf({ machineId, paneId }); selectTarget(machineId, paneId, "chat"); };
  const modeList = (column: boolean): ReactNode => (
    <ActivityInboxList ref={inbox.list} machines={sidebarMachines} watching={auth?.role === "watch"} wide={column} filter={inbox.filter} onFilter={inbox.setFilter} query={inbox.query} onQuery={inbox.setQuery} scroll={inbox.scroll} focus={{ ...inbox.focus, row: threadClose.suppressedReturnRow(returnTo) }}
      current={column && !inbox.shown && selectedPaneId !== null ? sidebarPinKey(selectedMachineId, selectedPaneId) : null}
      onOpen={openThread}
      queue={queueSnapshot === null ? undefined : { snapshot: queueSnapshot, onOpen: setQueueOpen, onChange: setQueueSnapshot }}
      onNew={openNewOn} onNewTab={(machineId, workspaceId) => actions.openNewTab({ machineId, workspaceId })} onClosed={handleInboxClosed} continuesByMachine={continuesByMachine} onContinueIn={setContinueInTarget} questionReads={inbox.questionReads} summaryReads={inbox.summaryReads}
      {...(column ? {} : { more: { label: moreBase, expanded: more !== null && moreOnList, popup: isSheetWidth ? "dialog" : "menu", onPress: toggleMore }, note: <HeaderNote note={listNote} /> })} connection={!column && listNote === null ? rosterConnection : null} failure={listError === null ? null : { error: listError, retry: load }} />
  );
  // the round More of the wide layout's thread top: More lists what it would in the header
  const roundMore = (
    <span className="header-more">
      <button type="button" className="icon-button inbox-round header-more-button" aria-label={t("More")} title={t("More")} aria-haspopup={isSheetWidth ? "dialog" : "menu"}
        aria-expanded={more !== null || groupItems.length > 0 || inboxMoveActive} onClick={(event) => toggleMore(event.currentTarget)}>
        <Ellipsis />
      </button>
    </span>
  );
  const inboxThread = selectedPane !== null ? { machines, machineId: selectedMachineId, pane: selectedPane, connection: headerConnection, watching: viewOnly(selectedMachineId), severalPcs: sidebarMachines.length > 1 } : null;
  const filesBeside = filesOpen && filesDocked && selectedPane !== null && !filesCovered;
  const toggleFiles = (): void => {
    if (filesBeside) setFilesOpen(false);
    else { actions.counted?.("files", "button"); revealFiles(); }
  };
  const filesDialog = (docked: boolean): ReactNode => selectedPane && (
    <LazyFilesHost docked={docked} covered={filesCovered} viewing={(viewing !== null && !fileDocked) || diffViewing !== null} onClose={() => setFilesOpen(false)} resetKey={`${selectedMachineId}:${selectedPane.pane_id}:${docked}`}>
      <FilesDialog phoneBackOwned docked={docked} covered={docked && filesCovered} panelStart={docked ? <FilePanelResizer width={filePanelWidth} onResize={setFilePanelWidth} /> : undefined}
        start={selectedPane.foreground_cwd ?? selectedPane.cwd ?? ""} paneId={selectedPane.pane_id} viewing={(viewing !== null && !fileDocked) || diffViewing !== null} onOpenFile={viewFile}
        onOpenDiff={(comparison, file) => openDiff({ machineId: selectedMachineId, paneId: selectedPane.pane_id, directory: selectedPane.foreground_cwd ?? selectedPane.cwd ?? null, ...comparison, path: file.path, oldPath: file.old_path })}
        onBrowseFolders={(path) => actions.openPalette(folderQueryFor(path, null))}
        onReopenPanel={actions.reopenPanel}
        machineName={selectedMachineId !== LOCAL_MACHINE || machines.length > 1 ? selectedMachine?.name : undefined}
        onClose={() => setFilesOpen(false)} />
    </LazyFilesHost>
  );

  return (
    <RosterContext.Provider value={store}>
    <PagePcs machines={machines} onAdded={actions.connectPc} desktopMode={desktopPcMode} desktopAccountVisible={desktopAccountVisible} shown={pcListShown} watching={auth?.role === "watch"} carrierLost={carrierLost !== null} terminal={machineSessions.peek("local")?.socket}>
    <RosterActivity listed={machines} shown={sidebarMachines} selectedMachineId={selectedMachineId} selectedPaneId={selectedPaneId}
      presentedPaneId={presentedPaneId} panePresence={panePresence} listShown={inbox.shown} activityRef={activityRef}
      onOpen={(machineId, paneId) => { if (fapOpenRef.current) closeFapSurface(); selectTarget(machineId, paneId, inMode ? "chat" : undefined); }}>
    <MachineSessionsProvider sessions={machineSessions} machineIds={machines.map((machine) => machine.id)}><MachineContext.Provider value={selectedMachineId}><AppLayoutContext.Provider value={appLayout}><div className={`app${(inMode ? !inboxWide : sidebarCollapsed) ? " sidebar-collapsed" : ""}${inMode ? " is-inbox" : ""}${listScreen ? " is-inbox-list" : ""}${inboxWide ? " is-inbox-wide" : ""}${inboxWide && !inbox.shown && selectedPane !== null && !chatShown ? " is-inbox-terminal" : ""}${tabRoom ? " is-inbox-tab-room" : ""}${glassHeader ? " has-glass-header" : ""}`} style={sidebarWidth === null && filePanelWidth === null ? undefined : {
      ...(sidebarWidth === null ? {} : { "--sidebar-user-w": `${sidebarWidth}px` }),
      ...(filePanelWidth === null ? {} : { "--file-panel-user-w": `${filePanelWidth}px` }),
    } as CSSProperties}>
      {selectedPane !== null && !guideShown && !inbox.shown && <h1 className="visually-hidden"><SessionSummaryContext.Consumer>{({ title }) => title}</SessionSummaryContext.Consumer></h1>}
      <AppHeader
        settings={settings} resolvedTheme={resolvedTheme} auth={auth} selectedMachineId={selectedMachineId} selectedMachine={selectedMachine} snapshot={snapshot}
        viewOnly={viewOnly} health={health} localFreshness={localFreshness} terminalPeek={terminalPeek} note={note} drawerOpen={drawerOpen} setDrawerOpen={setDrawerOpen}
        toggleDrawerByButton={toggleDrawerByButton} secondTapOfOpening={secondTapOfOpening} wideScreen={wideScreen} sidebarCollapsed={sidebarCollapsed}
        setSidebarCollapsed={setSidebarCollapsed} peekToggleRef={peekToggleRef} peekToggleHandlers={peekToggleHandlers} openPalette={openPalette}
        renameRequest={renameRequest} clearRenameRequest={clearRenameRequest} closeTabRequest={closeTabRequest} clearCloseTabRequest={clearCloseTabRequest}
        addPcTo={addPcTo} paneActionsRef={paneActionsRef} filesDocked={filesDocked} guideShown={guideShown} drawerHead={drawerHead} picks={picks} selectPane={selectPane}
        selectedPane={selectedPane} selectedWorkspace={selectedWorkspace} targetHerdr={targetHerdr} shownHerdr={shownHerdr}
        selectedAgent={selectedAgent} terminalAttach={terminalAttach} view={view} pressPane={pressPane} setView={setView} alertsOffDot={alertsOffDot}
        headerConnection={headerConnection} chipConnected={chipConnected} connWord={connWord} session={session} sessionLines={sessionLines} sessionShort={sessionShort}
        position={position} actions={actions} herdrPrefixWaiting={herdrPrefixWaiting} pcSwitch={pcSwitch} shortcutTitle={shortcutTitle}
        isSheetWidth={isSheetWidth} tabsInHeader={tabsInHeader} tabSheet={tabSheet} toggleTabSheet={toggleTabSheet} closeTabSheet={closeTabSheet} more={more}
        toggleMore={toggleMore} closeMore={closeMore} moreGroup={moreGroup} closeMoreGroup={closeMoreGroup} groupItems={groupItems}
        moreItems={(summary) => inMode ? modeMoreItems(summary) : moreItems(summary)} chatShown={chatShown} preloadFiles={preloadFiles} phoneTabRow={phoneTabRow} workspaceTabCount={workspaceTabCount}
        stripInHeader={stripInHeader} statusBarShown={statusBarShown} showWaiting={showWaiting} moreBase={moreBase} moreElsewhere={inboxMoveActive}
        moreCrumbGoal={moreCrumbGoal} filesBeside={filesBeside} toggleFiles={toggleFiles}
        fapAvailable={fapActivated} fapOpen={fapOpen} onToggleFap={toggleFapSurface}
        inboxShell={{ inMode, shown: inbox.shown, hidden: listScreen || inboxWide, back: inbox.enabled && !inbox.shown && !drawerOpen && !guideShown && !inboxWide ? inbox.back : null,
          moreOnList, thread: !inbox.shown ? inboxThread : null, moreWaiting: moreWaitingOf }} />

      <PanePressContext.Provider value={pressPane}>
      <div className="app-body">
        {!inMode && wideScreen && sidebarCollapsed && (
          <SidebarRail
            machines={sidebarMachines}
            selectedMachineId={selectedMachineId}
            selectedPaneId={selectedPaneId}
            newDisabled={viewOnly(selectedMachineId) || selectedMachine?.state !== "connected"}
            onExpand={() => setSidebarCollapsed(false)}
            onNew={() => { actions.counted?.("new_workspace", "button"); actions.openNewSession(); }}
            onSelect={(machineId, paneId) => { if (fapOpen) closeFapSurface(); selectTarget(machineId, paneId); }}
            onPalette={() => openPalette()}
            onSettings={() => setSettingsOpen(true)}
          />
        )}
        {inMode ? (inboxWide && <aside className="sidebar inbox-column">
          <SummaryInboxRail onExit={leaveMode} onInbox={() => inbox.list.current?.toTop()} onOpen={openThread}
            alerts={{ on: bell.on, title: bell.title, toggle: () => void bell.run() }} onSettings={actions.openSettings} shortcutTitle={shortcutTitle}
            connection={rosterConnection} saidByThread={!inbox.shown && selectedPane !== null && note === null && rosterConnection === headerConnection} />
          {modeList(true)}
          <SidebarResizer width={sidebarWidth} onResize={setSidebarWidth} />
        </aside>) : <aside id="workspace-drawer" className={`sidebar${drawerOpen ? " is-open" : ""}${sidebarPeeking ? " is-peek" : ""}`} role={drawerModal ? "dialog" : undefined} aria-modal={drawerModal ? true : undefined} tabIndex={drawerModal ? -1 : undefined} aria-label={drawerModal ? t("Workspace list") : undefined}
          aria-owns={drawerModal ? "drawer-toggle" : undefined} ref={drawerRef} {...peekSidebarHandlers} onPointerOver={preloadSidebarSettings} onFocus={preloadSidebarSettings}>
          {drawerHead && <button type="button" className="visually-hidden drawer-close" aria-controls="workspace-drawer" aria-expanded="true" onClick={() => setDrawerOpen(false)}>{t("Close workspace list")}</button>}
          {listError && <div className="error-state" role="alert"><p>{listError}</p><button className="btn" onClick={() => void load()}>{t("Retry")}</button></div>}
          <RenderBoundary resetKey={null} fallback={(retry) => <RegionCrash message={t("The sidebar can't be shown.")} retry={retry} />}>
            <CrashProbe region="sidebar" />
            <ReorderContext.Provider value={reorderCoordinator}><MachineSidebar machines={sidebarMachines} allMachines={machines} watching={auth?.role === "watch"} appLayout={appLayoutOn} drawerOpen={drawerOpen} filterRequest={sidebarFilterRequest} selectedMachineId={selectedMachineId} selectedPaneId={selectedPaneId} actions={actions} onSelect={(machineId, paneId) => { if (fapOpen) closeFapSurface(); selectTarget(machineId, paneId); }} closeDrawer={() => setDrawerOpen(false)} continuesByMachine={continuesByMachine} onContinueIn={setContinueInTarget} onUsageLogin={(paneId) => { selectTarget("local", paneId, "terminal"); void load(); }} onSetup={(machine, update = false) => { setUpdateRemote(update); setMachineDialog(machine); }} onNew={openNewOn}
              carrierLost={carrierLost === null ? null : { at: carrierLost, retry: () => void load() }}
              footerStart={<>{setupRow}{queueSupported && <QueueFootEntry snapshot={queueSnapshot} onOpen={() => actions.openQueue?.()} />}</>} inbox={modeOffered && !inMode ? { open: () => { actions.counted?.("inbox", "button"); enterInbox(); } } : null} /></ReorderContext.Provider>
          </RenderBoundary>
          <SidebarResizer width={sidebarWidth} onResize={setSidebarWidth} />
        </aside>}

        {!inMode && <div className={`scrim${drawerOpen ? " is-open" : ""}`} aria-hidden="true" onClick={() => setDrawerOpen(false)} />}

        <OpenFileContext.Provider value={selectedPaneId !== null ? viewFile : null}>
        <WebPanelContext.Provider value={openWebPage}>
        <div ref={paneColumnRef} className={`pane-column${chatShown ? " is-chat" : ""}${hasTabMenu ? " has-tab-menu" : ""}`} inert={drawerModal || undefined}>
        <UpdateNotice updates={updates} onOpen={() => { setSettingsSection("updates"); setSettingsOpen(true); }} />
        <RestoreNotice />
        <DesktopUpdateNotice update={desktopUpdate} />
        <TelemetryNotice enabled={locked === false && setupGuide.settled && !guideShown} onOpen={() => { setSettingsLinkPage("about"); setSettingsLinkSection("telemetry"); setSettingsOpen(true); }} />
        <MachineActionBanner machines={machines} onSetup={(machine, update = false) => { setDrawerOpen(false); setUpdateRemote(update); setMachineDialog(machine); }} />
        {layoutNotice && <p className="pane-notice" role="alert">{layoutNotice}</p>}
        {threadClose.error && inMode && !inbox.shown && (
          <div className="thread-close-error" role="alert">
            <span className="thread-close-error-text">{threadClose.error.message}{threadClose.error.detail !== null && <><br /><code>{threadClose.error.detail}</code></>}</span>
            <button type="button" className="icon-button thread-close-error-dismiss" aria-label={t("Dismiss")} onClick={threadClose.clearError}>
              <X aria-hidden="true" />
            </button>
          </div>
        )}
        {/* the last answer that got through: a listener does not stop because herdr's ping failed */}
        {exposure && !(exposureDirect && directNotice.dismissed) && <LanExposureNotice host={exposure.host} direct={exposureDirect} onOpen={() => { setSettingsLinkPage("environments"); setSettingsOpen(true); }} onDismiss={directNotice.dismiss} />}
        {relayNoticeInfo && !relayNotice.dismissed && <RelayNotice notice={relayNoticeInfo} onOpen={() => { setSettingsLinkPage("environments"); setSettingsLinkSection("account"); setSettingsOpen(true); }} onDismiss={relayNotice.dismiss} />}
        {health !== null && <MoveSuggestion key={health.web_ui?.server_id ?? ""} pc={health.web_ui?.server_id ?? ""} enabled={locked === false && auth?.role === "drive" && setupGuide.settled && !guideShown && selectedMachineId === LOCAL_MACHINE} onStarted={() => { setSettingsLinkPage("runtime"); setSettingsOpen(true); }} />}
        <SecurityNotice machineId={selectedMachineId} pc={selectedMachine?.name} row={selectedMachine} />
        <PushHealthNotice onRepair={repairNotifications} onOpen={() => { setSettingsLinkPage("alerts"); setSettingsOpen(true); }} />
        <InstallHint />
        <DesktopAppHint />
        {setupGuide.guide !== null && setupGuide.paused && <SetupGuideResume onResume={setupGuide.resume} />}
        {prompts.length > 0 && <RelayPairingPrompt pairings={prompts} onDecided={rereadOwnJoins} />}
        <RemotePairingPrompt pairings={remotePairings} pcName={machines.find((machine) => machine.id === "local")?.name} />
        {/* always there: it keeps what an approval left to say after its request is gone from this PC */}
        {pairedNotices.length > 0 && <DevicePairedNotice events={pairedNotices} onDismiss={dismissPairedNotice} onOpen={(event) => { dismissPairedNotice(event); setSettingsLinkPage("environments"); setSettingsOpen(true); }} />}
        {/* the hosted app's sign-in again comes back to this page, which goes on with the add */}
        {health !== null && <UnconfirmedPcNotices enabled={machineSessions.peek("local")?.socket?.accountOpensAll() === true}
          onSignInAgain={hostedSignIn?.signInAgain} />}
        {/* The PC's pending-redemptions stream owns the list; a decline response can arrive after a newer event. */}
        <PendingKeys pending={ownWindow ? [] : pendingKeys} onDecline={(id) => { void declinePendingKey(id).catch((error: unknown) => console.warn("Ovis: the device was not declined", error instanceof Error ? error.name : error)); }} />
        {removedNotices.length > 0 && <DeviceRemovedNotice events={removedNotices} onDismiss={dismissRemovedNotice} />}
        {setupGuide.guide === null && <FirstStartHints active={locked === false} />}
        {setupGuide.guide !== null && !fapOpen && <MachineContext.Provider value="local"><LazySurface mode="page" hidden={setupGuide.paused} onClose={setupGuide.close} resetKey={setupGuide.guide.step}><SetupGuide auth={auth} security={security} opensAll={machineSessions.peek("local")?.socket?.accountOpensAll() === true} onEnableAlerts={enableNotifications} settingsOpen={settingsOpen} pushOn={pushOn} sharedSettingsKnown={sharedSettingsKnown} notifications={notifications} hidden={setupGuide.paused} state={setupGuide.guide} dispatch={setupGuide.dispatch} onClose={setupGuide.close} onOpenSettings={(page) => { setSettingsLinkPage(page); setSettingsOpen(true); }}
          onOpenTelemetry={() => { setSettingsLinkPage("about"); setSettingsLinkSection("telemetry"); setSettingsOpen(true); }}
          // the tab was just made: picked before the roster has it, the pick would be released as a closed pane
          onOpenTerminal={(paneId) => { const at = picks.current; const latest = setupGuide.ticket(); void load().finally(() => { if (latest() && picks.current === at) selectTarget("local", paneId, "terminal"); }); }}
          onStarting={setupGuide.voidTickets}
          onPaired={() => void loadHealth()}
          onOpened={(paneId, agentStarted) => { if (agentStarted) actions.agentStarted("local", paneId);
            if (agentStarted && setupGuide.guide?.reopened !== true) { try { armHints(window.localStorage); } catch {} } setupGuide.finish(() => selectTarget("local", paneId)); void load(); }} /></LazySurface></MachineContext.Provider>}
        {fapOpen ? (
          <div
            className="fap-surface-host"
            data-testid="fap-surface"
            style={{ display: "flex", flex: "1 1 auto", flexDirection: "column", minWidth: 0, minHeight: 0 }}
          >
            <LazySurface mode="page" onClose={closeFapSurface} resetKey={fapLink?.threadId ?? "list"}>
              <FapThreadView
                threadId={fapLink?.threadId}
                bootId={health?.web_ui?.boot_id ?? undefined}
                harness={fapLink?.harness}
                cwd={
                  fapLink?.cwd ??
                  (selectedMachineId === LOCAL_MACHINE
                    ? (selectedPane?.foreground_cwd ?? selectedPane?.cwd ?? undefined)
                    : undefined)
                }
                terminalConnected={fapHostConnected}
                hostName={machines.find((machine) => machine.id === LOCAL_MACHINE)?.name}
                onSwitchToTerminal={closeFapSurface}
                onThreadChange={handleFapThreadChange}
              />
            </LazySurface>
          </div>
        ) : guideShown ? null :
        <AppPaneSlots
          apple={apple} settings={settings} resolvedEntry={resolvedEntry} auth={auth} machines={machines} selectedMachineId={selectedMachineId}
          selectedMachine={selectedMachine} snapshot={snapshot} viewOnly={viewOnly} selectedPaneId={selectedPaneId} terminalPeek={terminalPeek}
          setTerminalPeek={setTerminalPeek} endPeek={endPeek} autoSelected={autoSelected} wideScreen={wideScreen} viewPicks={viewPicks} split={split}
          lastKeyAtRef={lastKeyAtRef} paneDragging={paneDragging} paneAreaRef={paneAreaRef} tabDrag={tabDrag} paneControls={paneControls} findRequest={findRequest}
          searchRequest={searchRequest} requestSearch={requestSearch} searchable={searchable} renameRequest={renameRequest} clearRenameRequest={clearRenameRequest}
          closeTabRequest={closeTabRequest} clearCloseTabRequest={clearCloseTabRequest} paneActionsRef={paneActionsRef} openFile={openFile} setConnected={setConnected}
          setConnectedBefore={setConnectedBefore} paneLost={paneLost} setOutputStopped={setOutputStopped} setReportedBy={setReportedBy}
          handleServerMessage={handleServerMessage} picks={picks} selectPane={selectPane} selectedPane={selectedPane} selectedWorkspace={selectedWorkspace}
          targetHerdr={targetHerdr} selectedTitle={selectedTitle} tabPanelLabel={tabPanelLabel} terminalAttach={terminalAttach} lenses={lenses} view={view}
          pickView={pickView} setView={setView} openUnsent={openUnsent} splitOn={splitOn} others={others} shownSlots={shownSlots} rects={rects} follows={follows}
          activateSlot={activateSlot} closeSlot={closeSlot} selectInSlot={selectInSlot} dockSide={dockSide} splitDragOn={splitDragOn} paneDragOver={paneDragOver}
          paneDragLeave={paneDragLeave} paneDrop={paneDrop} dividers={dividers} resizeDivider={resizeDivider} gridPreview={gridPreview} actions={actions}
          tabsInHeader={tabsInHeader} tabSheet={tabSheet} closeTabSheet={closeTabSheet} classicStripInHeader={classicStripInHeader} paneHeadInMore={paneHeadInMore}
          paneSplit={paneSplit}
          continueInFor={(machineId, target) => {
            if (viewOnly(machineId) || !target.agent) return null;
            const offer = continuesByMachine.get(machineId);
            if (!offer?.continues || !canContinueAgent(target.agent) || filterContinueTargets(offer.agents, target.agent).length === 0) return null;
            const agent = target.agent;
            return () => setContinueInTarget({ machineId, workspaceId: target.workspace_id, paneId: target.pane_id, session: { agent, title: displayPaneTitle(target) || agent, cwd: target.cwd ?? null } });
          }}
          inboxPanes={{ shown: inbox.shown, cold: inbox.cold, inMode, threadDrawn,
            top: inboxWide && <ActivityThreadTop note={<HeaderNote note={herdrPrefixWaiting ? t("herdr prefix: press a key") : note} />}
              thread={!inbox.shown && note === null ? inboxThread : null}
              controls={!inbox.shown && selectedPane !== null ? <>
                <LensToggle view={view} peek={terminalPeek !== null} terminalAttach={terminalAttach} thread round
                  title={(label) => shortcutTitle(label, "toggle-view")} onToggle={() => actions.toggleView("header")} />
                {roundMore}
              </> : roundMore} />,
            list: listScreen && modeList(false), unchosen: inboxWide && inbox.shown }} />}
        {statusBarShown && selectedPane && <SessionSummaryContext.Consumer>{({ waiting, openNext, crumb }) => crumb && <StatusBar machineId={selectedMachineId} workspaceId={selectedPane.workspace_id}
           machine={crumb.machine} logoutWarning={singlePcLogoutWarning} place={crumb.folder === null ? crumb.workspace : `${crumb.workspace} › ${crumb.folder}`} path={crumb.path}
          session={sessionShort.length > 0 ? sessionShort.join(" · ") : null}
          pcLoad={pcLoadOn(settings, machines) ? <PcLoadStatus key={selectedMachine?.id ?? ""} machine={selectedMachine ?? null} /> : null}
          watching={viewOnly(selectedMachineId)}
          waiting={footShown ? 0 : waiting} onNextWaiting={openNext}
          connection={headerConnection ?? (chipConnected ? "live" : "lost")}
          connectionWord={headerConnection === "reconnecting" || headerConnection === "failed" ? connectionWord(headerConnection, t) : chipConnected ? t("Connected") : connWord} />}</SessionSummaryContext.Consumer>}
        </div>
        </WebPanelContext.Provider>
        </OpenFileContext.Provider>
        {viewing !== null && fileDocked && <MachineContext.Provider value={viewing.machineId}><LazySurface mode="docked" onClose={closeFile} resetKey={fileViewerKey(viewing)}>
          <FileViewer key={fileViewerKey(viewing)} docked panelStart={<FilePanelResizer width={filePanelWidth} onResize={setFilePanelWidth} />} path={viewing.path} paneId={viewing.paneId} onClose={closeFile} onOpen={(path) => openFile({ ...viewing, path, presentation })} onKind={reportFileKind} onTogglePresentation={toggleFilePresentation} keyboardActive={!settingsOpen} editable={fileEditable} />
        </LazySurface></MachineContext.Provider>}
        {filesOpen && filesDocked && filesDialog(true)}
        {webPage !== null && !(viewing !== null && fileDocked) &&
          <WebPanel key={webPage} url={webPage} docked={filePanelAvailable} covered={webDialogCover} onClose={() => closeWebPage()} panelStart={filePanelAvailable ? <FilePanelResizer width={filePanelWidth} onResize={setFilePanelWidth} /> : undefined} />}
      </div>
      </PanePressContext.Provider>

      <AppDialogs
        settings={settings} hiddenMachines={hiddenMachines} auth={auth} security={security} readBridgeHealth={readBridgeHealth} machineSessions={machineSessions}
        machines={machines} selectedMachineId={selectedMachineId} selectedMachine={selectedMachine} snapshot={snapshot} machinesRef={machinesRef}
        updateRemote={updateRemote} machineDialog={machineDialog} addPcPreset={addPcPreset} closeMachineDialog={closeMachineDialog}
        newSessionMachineId={newSessionMachineId} viewOnly={viewOnly} health={health} shownHealth={shownHealth} readLocalHealth={readLocalHealth} updates={updates}
        selectedPaneId={selectedPaneId} terminalPeek={terminalPeek} filePanelAvailable={filePanelAvailable} paletteOpen={paletteOpen} paletteQuery={paletteQuery}
        setPaletteOpen={setPaletteOpen} filesOpen={filesOpen} setFilesOpen={setFilesOpen} filesDocked={filesDocked} viewing={viewing} openFile={openFile}
        closeFile={closeFile} diffViewing={diffViewing} closeDiff={closeDiff} releaseDiff={releaseDiff} presentation={presentation} fileDocked={fileDocked}
        webPage={webPage} openDiffFile={openDiffFile} reportFileKind={reportFileKind} toggleFilePresentation={toggleFilePresentation}
        diffPaneObserving={diffPaneObserving} settingsOpen={settingsOpen} settingsLinkPage={settingsLinkPage} settingsLinkSection={settingsLinkSection}
        settingsSection={settingsSection} closeSettings={closeSettings} onSettingsPage={onSettingsPage} newSessionOpen={newSessionOpen} newPrefill={newPrefill}
        setNewFields={setNewFields} newSessionPending={newSessionPending} newTab={newTab} sessionHistory={sessionHistory} worktreeFor={worktreeFor}
        setWorktreeFor={setWorktreeFor} settingsSaveError={settingsSaveError} settingsSavePaused={settingsSavePaused} settingsSaveRetrying={settingsSaveRetrying}
        retrySettingsSave={retrySettingsSave} fileEditable={fileEditable} load={load} enableNotifications={enableNotifications} selectTarget={selectTarget}
        selectTargetRef={selectTargetRef} selectedPane={selectedPane} picturesByDefault={picturesByDefault} view={view} pickView={pickView} unsentFor={unsentFor}
        closeUnsent={closeUnsent} recover={recover} actions={actions} sidebarMachines={sidebarMachines} closeNewSession={closeNewSession}
        closeSessionHistory={closeSessionHistory} recentResumes={recentResumes} rememberResume={rememberResume} sessionHistoryWorkspace={sessionHistoryWorkspace}
        filesDialog={filesDialog} inMode={inMode}
        continueIn={{ target: continueInTarget, agents: (machineId) => continuesByMachine.get(machineId)?.agents, close: () => setContinueInTarget(null),
          continued: (machineId, paneId) => {
            setContinueInTarget(null);
            actions.agentStarted(machineId, paneId);
            if (inMode) openThread(machineId, paneId);
            else selectTarget(machineId, paneId);
            void load();
          } }} />
      <MachineContext.Provider value="local">
        <AgentQueueDialog open={queueOpen !== false} initialTaskId={typeof queueOpen === "string" ? queueOpen : undefined} snapshot={queueSnapshot} watching={auth?.role === "watch"} defaultFolder={selectedMachineId === "local" ? (selectedPane?.foreground_cwd ?? selectedPane?.cwd ?? null) : null} onClose={() => setQueueOpen(false)} onChange={setQueueSnapshot} onOpenPane={(paneId) => { setQueueOpen(false); selectTarget("local", paneId); void load(); }} />
      </MachineContext.Provider>
      {inboxMoveActive && inboxMoveMenu && (
        <RowMenu
          anchor={inboxMoveMenu.anchor}
          title={t("Move to workspace")}
          items={inboxMoveDestinations.map((entry): RowMenuItem => ({
            id: `workspace:${entry.workspace_id}`,
            label: entry.label,
            icon: Folder,
            run: () => {
              void actions.moveTabToWorkspace({ machineId: inboxMoveMenu.machineId, tabId: inboxMoveMenu.tabId, workspaceId: entry.workspace_id, notice: true }).catch(() => undefined);
            },
          }))}
          onClose={() => setInboxMoveMenu(null)}
        />
      )}
      <PaneCloseConfirm closing={threadClose.closing} onClose={threadClose.clearClosing} onConfirm={threadClose.confirmClosing} />
    </div></AppLayoutContext.Provider></MachineContext.Provider></MachineSessionsProvider>
    </RosterActivity>
    </PagePcs>
    </RosterContext.Provider>
  );
}
