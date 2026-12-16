import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { AppErrorBoundary } from "./components/AppErrorBoundary.tsx";
import { AppShell, type AppTab } from "./components/AppShell.tsx";
import { LocketProvider, useLocket } from "./lib/client-context.tsx";
import { isTauriRuntime, subscribeAppEvent, toggleDesktopWidget } from "./lib/runtime.ts";
import { FeedView } from "./views/FeedView.tsx";
import { LoginView } from "./views/LoginView.tsx";

const RollcallView = lazy(() =>
  import("./views/RollcallView.tsx").then((m) => ({ default: m.RollcallView })),
);
const StudioView = lazy(() =>
  import("./views/StudioView.tsx").then((m) => ({ default: m.StudioView })),
);
const ChatView = lazy(() => import("./views/ChatView.tsx").then((m) => ({ default: m.ChatView })));
const FriendsView = lazy(() =>
  import("./views/FriendsView.tsx").then((m) => ({ default: m.FriendsView })),
);
const SettingsView = lazy(() =>
  import("./views/SettingsView.tsx").then((m) => ({ default: m.SettingsView })),
);
const WidgetView = lazy(() =>
  import("./views/WidgetView.tsx").then((m) => ({ default: m.WidgetView })),
);

function ViewFallback() {
  return (
    <div className="flex h-full min-h-[240px] w-full items-center justify-center text-xs text-[var(--text-secondary)]">
      Đang tải giao diện...
    </div>
  );
}

function useHashIsWidget(): boolean {
  const [isWidget, setIsWidget] = useState(() => window.location.hash.startsWith("#/widget"));

  useEffect(() => {
    const sync = () => {
      const next = window.location.hash.startsWith("#/widget");
      setIsWidget(next);
      document.documentElement.classList.toggle("is-widget-route", next);
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  return isWidget;
}

function DesktopRouter() {
  const isWidget = useHashIsWidget();
  const { authStatus, settings } = useLocket();
  const [activeTab, setActiveTab] = useState<AppTab>("feed");
  const [feedFriendUid, setFeedFriendUid] = useState<string | null>(null);
  const [chatPeerUid, setChatPeerUid] = useState<string | null>(null);
  const widgetAutoOpenedRef = useRef(false);

  useEffect(() => {
    if (isWidget) return;
    let unsub: (() => void) | undefined;
    void subscribeAppEvent<{ tab: AppTab }>("locket:navigate-tab", (payload) => {
      if (payload?.tab) {
        if (payload.tab !== "feed") setFeedFriendUid(null);
        setActiveTab(payload.tab);
      }
    }).then((fn) => {
      unsub = fn;
    });
    return () => unsub?.();
  }, [isWidget]);

  useEffect(() => {
    if (
      !isWidget &&
      authStatus === "authenticated" &&
      settings.openWidgetOnStart &&
      isTauriRuntime() &&
      !widgetAutoOpenedRef.current
    ) {
      widgetAutoOpenedRef.current = true;
      void toggleDesktopWidget(true);
    }
  }, [isWidget, authStatus, settings.openWidgetOnStart]);

  if (isWidget) {
    return (
      <AppErrorBoundary variant="widget">
        <Suspense fallback={null}>
          <WidgetView />
        </Suspense>
      </AppErrorBoundary>
    );
  }

  if (authStatus === "booting") {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-[var(--bg-canvas)] text-sm text-[var(--text-secondary)]">
        Đang khởi động Keepframe...
      </div>
    );
  }

  if (authStatus === "unauthenticated") {
    return <LoginView />;
  }

  return (
    <AppShell
      activeTab={activeTab}
      onSelectTab={(tab) => {
        if (tab !== "feed") setFeedFriendUid(null);
        setActiveTab(tab);
      }}
    >
      <Suspense fallback={<ViewFallback />}>
        {activeTab === "feed" ? <FeedView initialFriendUid={feedFriendUid} /> : null}
        {activeTab === "rollcall" ? <RollcallView /> : null}
        {activeTab === "studio" ? <StudioView onPosted={() => setActiveTab("feed")} /> : null}
        {activeTab === "chat" ? <ChatView initialPeerUid={chatPeerUid} /> : null}
        {activeTab === "friends" ? (
          <FriendsView
            onOpenFeedForFriend={(friendUid) => {
              setFeedFriendUid(friendUid);
              setActiveTab("feed");
            }}
            onOpenChatWithFriend={(peerUid) => {
              setChatPeerUid(peerUid);
              setActiveTab("chat");
            }}
          />
        ) : null}
        {activeTab === "settings" ? <SettingsView /> : null}
      </Suspense>
    </AppShell>
  );
}

export function App() {
  return (
    <AppErrorBoundary variant="main">
      <LocketProvider>
        <DesktopRouter />
      </LocketProvider>
    </AppErrorBoundary>
  );
}
