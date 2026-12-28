import { Switch, Route, useLocation } from "wouter";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "./lib/queryClient";
import { Toaster } from "@/components/ui/toaster";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { useStore } from "@/lib/store";
import { assignableRoles } from "@shared/access";
import { api } from "@/lib/api";
import { lazy, Suspense, useEffect, type ComponentType } from "react";
import Forbidden from "@/pages/Forbidden";
import Login from "@/pages/Login";
import NotFound from "@/pages/not-found";

const Home = lazy(() => import("@/pages/Home"));
const Inventory = lazy(() => import("@/pages/Inventory"));
const Equipment = lazy(() => import("@/pages/Equipment"));
const Chat = lazy(() => import("@/pages/Chat"));
const Timeline = lazy(() => import("@/pages/Timeline"));
const Employees = lazy(() => import("@/pages/Employees"));
const Menu = lazy(() => import("@/pages/Menu"));
const Sales = lazy(() => import("@/pages/Sales"));
const Schedule = lazy(() => import("@/pages/Schedule"));
const WeeklyTasks = lazy(() => import("@/pages/WeeklyTasks"));
const SettingsPage = lazy(() => import("@/pages/Settings"));

interface PageProps {
  categoryColor?: string;
}

function RouteFallback() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-black text-sm text-muted-foreground" role="status">
      Loading...
    </div>
  );
}

function PrivateRoute({ component: Component, categoryColor }: { component: ComponentType<PageProps>; categoryColor?: string }) {
  const { currentUser } = useStore();
  const [, setLocation] = useLocation();

  useEffect(() => {
    if (!currentUser) {
      setLocation("/login");
    }
  }, [currentUser, setLocation]);

  if (!currentUser) return null;

  return <Component categoryColor={categoryColor} />;
}

function Router() {
  const { currentUser } = useStore();

  return (
    <Suspense fallback={<RouteFallback />}>
      <Switch>
        <Route path="/login" component={Login} />

        <Route path="/">
          {() => <PrivateRoute component={Home} />}
        </Route>

        <Route path="/inventory">
          {() => <PrivateRoute component={Inventory} categoryColor="#4CAF50" />}
        </Route>

        <Route path="/equipment">
          {() => <PrivateRoute component={Equipment} categoryColor="#FFC107" />}
        </Route>

        <Route path="/menu">
          {() => <PrivateRoute component={Menu} categoryColor="#009688" />}
        </Route>

        <Route path="/chat">
          {() => <PrivateRoute component={Chat} categoryColor="#FFFFFF" />}
        </Route>

        <Route path="/timeline">
          {() => <PrivateRoute component={Timeline} categoryColor="#FF9800" />}
        </Route>

        <Route path="/employees">
          {() => !currentUser || assignableRoles(currentUser).length > 0
            ? <PrivateRoute component={Employees} categoryColor="#E91E63" />
            : <Forbidden />
          }
        </Route>

        <Route path="/sales">
          {() => <PrivateRoute component={Sales} categoryColor="#00E676" />}
        </Route>

        <Route path="/schedule">
          {() => <PrivateRoute component={Schedule} categoryColor="#3B82F6" />}
        </Route>

        <Route path="/settings">
          {() => <PrivateRoute component={SettingsPage} />}
        </Route>

        <Route path="/tasks">
          {() => <PrivateRoute component={WeeklyTasks} categoryColor="#A855F7" />}
        </Route>

        <Route component={NotFound} />
      </Switch>
    </Suspense>
  );
}

function App() {
  const { setCurrentUser } = useStore();
  const [, setLocation] = useLocation();

  useEffect(() => {
    let cancelled = false;
    api.auth.me()
      .then((user) => {
        if (!cancelled) setCurrentUser(user);
      })
      // Keep the session on network or server errors. A 401 is handled by "flowops:unauthorized".
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [setCurrentUser]);

  useEffect(() => {
    const onUnauthorized = () => {
      queryClient.clear();
      setCurrentUser(null);
      localStorage.removeItem("flowops-storage");
      setLocation("/login");
    };
    window.addEventListener("flowops:unauthorized", onUnauthorized);
    return () => window.removeEventListener("flowops:unauthorized", onUnauthorized);
  }, [setCurrentUser, setLocation]);

  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <Router />
        <Toaster />
      </QueryClientProvider>
    </ErrorBoundary>
  );
}

export default App;
