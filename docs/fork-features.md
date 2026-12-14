# Fork features

What this fork (`jimbb/herdr-web-ui`, branch `deploy/main-local-3`) carries on top of upstream Ovis, and
how it catches up with upstream. Each feature says what it does, where it lives, and whether an upstream
pull request offers it or it stays in the fork.

## Features

| Feature | What it does | Where it lives | Upstream |
|---|---|---|---|
| Agent Inbox mode | The agent list and a thread it opens, as a mode of the app on a phone and a desktop: the footer's Inbox button, More's and the palette's Open agent inbox, `?app=inbox`, and the phone's start-in-the-inbox choice. Upstream removed it in #5271, #5301 and #5304; the fork keeps it. | `apps/web/src/components/InboxList.tsx`, `InboxMode.tsx`, `InboxRail.tsx`, `apps/web/src/lib/inboxMode.ts`, `useInbox.ts`, `agentInbox.ts`, `useInboxQuestions.ts`, `useInboxSummaries.ts` | fork-only |
| Inbox extras | A row's Close and the open thread's Close pane (with the shared confirmation), queue rows, Group by project with each project's new-agent +, helpers nested under their agents, the tab's auto-title on its own line, shell-prompt rows named by their workspace (in the Agents list too), Move to workspace from a thread, a thread keeping its view when its pane moves, and Continue in… from a row or a thread. New workspace also adds to an open workspace of the same folder. | `apps/web/src/components/InboxList.tsx`, `InboxQueueRow.tsx`, `PaneCloseConfirm.tsx`, `apps/web/src/lib/inboxThreadClose.ts`, `inboxThreadMove.ts`, `paneClose.ts`, `paneMove.ts` (`keptMoveView`), `newSession.ts` (`matchingWorkspaceForFolder`), `apps/web/src/components/AgentSidebar.tsx` (`agentRowTitle`) | fork-only |
| Agent queue | Per-project task queues run by the standalone agent-queue service (127.0.0.1:7318, token in `~/.config/agent-queue/token`): the server bridges its events, launches its tasks in herdr-core tabs with the dialog's launch settings, tells it each pane's status, and proxies `/api/queue`. The Agent Queue dialog, its sidebar foot entry and its More and palette entries drive it; the demo has its own in-memory queue. There is no in-process dispatcher. | `apps/host/services/agent-queue-bridge.ts`, `packages/protocol/agent-queue.ts`, `packages/protocol/agent-launch.ts` (`launchSpecFromPreferences`), `apps/web/src/components/AgentQueueDialog.tsx`, `apps/web/src/lib/agentQueue.ts`, `apps/web/site/demo/queue.ts` | fork-only |
| Background hold and agent errors | A head agent at rest stays shown as waiting on background work while the hc terminals it started still work or ask, and for a short grace after. An agent that reports its own error (herdr-core's `error` state, agy's executor error) rests as a failed turn and alerts once. | `apps/host/core/child-background-hold.ts`, `agent-error-rest.ts`, `status.ts`, `status-collector.ts`, `apps/host/herdr-host/collector.ts`, `packages/hc/core-model.ts` | fork-only |
| Continue in… | Hands an agent's session to another agent with the `continues` CLI, in a new tab of the same workspace: from the pane menu, Session History, the Agents list and the Inbox, where `continues` is installed on the PC. | `apps/host/core/session-history.ts` (`continueHistory`), `apps/host/routes/session-history-routes.ts`, `apps/host/panes/continues.ts`, `apps/host/panes/agent-launch.ts` (`continueAgentLaunch`), `packages/protocol/continues.ts`, `apps/web/src/components/ContinueInDialog.tsx`, `apps/web/src/lib/useContinuesOffered.ts` | upstream PR #5277 |
| Recent folders, newest pane first | The folder of a pane opened since the PC's last snapshot moves to the front of New workspace's recent folders. | `apps/web/src/lib/recent-directories.ts` (`openedFolders`), `apps/web/src/lib/useMachineRoster.ts` (`useRecentFolderMemory`) | upstream PR #5793 |
| Caveman Code | Caveman Code in the agent catalog and pickers, started in the pane's shell, with Chat on Linux through the web UI's extension (`bun scripts/install-caveman-integration.ts`). | `apps/host/agents/caveman/caveman.ts`, `apps/host/integrations/caveman-code.ts`, `scripts/install-caveman-integration.ts`, `packages/protocol/agent-catalog-entries.ts` | fork-only |
| Command Code questions | Command Code's ask_user_question panel (single and multiple choice, free text, multi-question tabs and the Review step) answered from a Chat card. | `apps/host/dialogs/cmd.ts` | fork-only |

The fork's own changelog fragments are in `changelog.d/`: `agy-error-alert.md`, `caveman-code.md`,
`continue-in.md`, `inbox-close-agent.md`, `inbox-queue-projects.md`.

## Catch-up

1. Carry the Agent Inbox first: revert upstream's removal (`carry/agent-inbox`, the revert of #5271) onto
   the new upstream main, with the helpers later upstream cleanups took out, until it typechecks and its tests pass.
2. Port the other features one by one onto upstream's current code and APIs, one commit per feature that names
   the original commits. Skip what upstream has gained in the meantime, and never bring back the in-process queue
   dispatcher.
3. Review the result against an acceptance checklist written from the original commits, then run the checks:
   install, typecheck, lint, the full unit suite compared with plain upstream, the build and the PTY host.
