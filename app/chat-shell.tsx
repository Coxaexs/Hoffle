"use client";
import { useMemo, useRef, useState } from "react";
import { basePath } from "./lib/client";
import { AuthGate } from "./components/auth-gate";
import { findThemeById } from "@/lib/themes";
import { useShellState } from "./hooks/chat-shell/use-shell-state";
import { useShellSession } from "./hooks/chat-shell/use-shell-session";
import { useShellRealtime } from "./hooks/chat-shell/use-shell-realtime";
import { useShellVoice } from "./hooks/chat-shell/use-shell-voice";
import { useShellHistory } from "./hooks/chat-shell/use-shell-history";
import { useShellActions } from "./hooks/chat-shell/use-shell-actions";
import { useShellCommands } from "./hooks/chat-shell/use-shell-commands";
import { useShellMessaging } from "./hooks/chat-shell/use-shell-messaging";
import { useShellComposer } from "./hooks/chat-shell/use-shell-composer";
import { useMacShell } from "./hooks/chat-shell/use-mac-shell";
import { syncModuleSwitches, useModulesOff } from "./lib/modules";
import { syncLoungeLayout } from "./lib/lounge-layout";
import { renderChatShell } from "./components/chat/shell/chat-shell-view";
import { AiAgeGate } from "./components/ai-age-gate";
import { TermsConsent } from "./components/terms-consent";
import { Hoffy } from "./components/hoffy";
import { EventCardProvider, type EventCardHost } from "./components/event-file-card";
import { GuestBanner } from "./components/guest-banner";

// The app's main screen. Its state and handlers live in a chain of hooks
// (app/hooks/chat-shell/, called in this order every render) and its markup
// in app/components/chat/shell/chat-shell-view.tsx.
export function ChatShell() {
  const state = useShellState();
  const session = useShellSession(state);
  const realtime = useShellRealtime(session);
  const voiceState = useShellVoice(realtime);
  const history = useShellHistory(voiceState);
  const actions = useShellActions(history);
  const commands = useShellCommands(actions);
  const messaging = useShellMessaging(commands);
  const shell = useShellComposer(messaging);
  useMacShell(shell);
  const {
    applyTheme, bootstrap, oauth, openSignup, ready, setBootstrap, setUser, turnstileSiteKey, user,
  } = shell;
  // Read before the sign-in form takes the token out of the address bar. The
  // first render is the boot screen either way, so this cannot upset hydration.
  const [resetLink, setResetLink] = useState(
    () => typeof window !== "undefined" && new URLSearchParams(window.location.search).has("reset"),
  );
  // For event cards (.ics files in chat). The ref keeps the value steady, so
  // messages do not all render again with every change in the shell.
  const shellRef = useRef(shell);
  shellRef.current = shell;
  const eventServerId = shell.inDmHome ? null : shell.activeServer?.id ?? null;
  const eventCards = useMemo<EventCardHost>(() => {
    const room = (channelId: string) => shellRef.current.voiceChannels.find((channel) => channel.id === channelId);
    return {
      serverId: eventServerId,
      refresh: shell.eventsRefresh,
      voiceName: (channelId) => room(channelId)?.name ?? null,
      // Shows the room with its own Join button; nobody lands in a call from chat.
      openRoom: (channelId) => {
        if (!room(channelId)) return;
        shellRef.current.setStageChannelId(channelId);
        shellRef.current.setMobileNav(false);
      },
    };
  }, [eventServerId, shell.eventsRefresh]);
  // Before anything below renders, so buttons for switched-off modules never flash.
  syncModuleSwitches(user?.disabledModules, shell.activeServer?.disabledModules);
  syncLoungeLayout(shell.activeServer?.loungeLayout);
  useModulesOff();

  if (!ready) {
    return (
      <main className="app-shell booting">
        <div className="boot-card hoffy-boot-card">
          <Hoffy motion="boot" size={132} id="hoffy-boot" />
          <p className="hoffy-boot-text">Opening Hoffle…</p>
          <p className="hoffy-boot-about">
            An open-source, self-hostable chat app: voice channels with screen sharing, servers, DMs and friends, on web and desktop. AGPL-3.0, no tracking.
          </p>
        </div>
      </main>
    );
  }

  // A reset link has to open its form for someone signed in here too; it used
  // to drop them straight into the app with the link unused.
  if (!user || resetLink) {
    return (
      <main className="app-shell">
        <AuthGate
          bootstrap={bootstrap}
          openSignup={openSignup}
          turnstileSiteKey={turnstileSiteKey}
          oauth={oauth}
          onLeaveReset={user ? () => setResetLink(false) : undefined}
          onSignedIn={(signedIn, defaultTheme) => {
            // The app behind the form was loaded for the old session, maybe
            // even another account: start clean.
            if (resetLink && user) {
              window.location.reload();
              return;
            }
            setResetLink(false);
            const startTheme = defaultTheme && findThemeById(defaultTheme);
            if (startTheme) applyTheme(startTheme);
            // Whoever just claimed a fresh Hoffle goes straight to Finish setting up.
            if (bootstrap && signedIn.isInstanceAdmin) {
              window.location.assign(`${basePath}/finish-setup`);
              return;
            }
            setUser(signedIn);
            setBootstrap(false);
          }}
        />
      </main>
    );
  }

  return (
    <>
      <EventCardProvider value={eventCards}>{renderChatShell({ ...shell, user })}</EventCardProvider>
      <TermsConsent />
      <AiAgeGate />
      <GuestBanner user={user} onSaved={setUser} />
    </>
  );
}
