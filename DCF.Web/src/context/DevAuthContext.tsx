import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from 'react';
import { DEV_USERS } from './devUsers';
import type { DevUser } from './devUsers';

interface DevAuthValue {
  isAuthenticated: boolean;
  isLoading: boolean;
  user: { name: string; email: string } | null;
  login: (sub: string) => void;
  logout: () => void;
  getAccessTokenSilently: () => Promise<string>;
}

const STORAGE_KEY = 'dcf_dev_user';

const DevAuthContext = createContext<DevAuthValue | null>(null);

export function DevAuthProvider({ children }: { children: React.ReactNode }) {
  const [currentUser, setCurrentUser] = useState<DevUser | null>(() => {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored ? (DEV_USERS.find(u => u.sub === stored) ?? null) : null;
  });

  const currentUserRef = useRef(currentUser);

  // Layout effects run before any useEffect in the tree, so a useEffect that asks for a token on
  // sign-in already gets the new user's.
  useLayoutEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  function login(sub: string) {
    const user = DEV_USERS.find(u => u.sub === sub);
    if (!user) return;
    localStorage.setItem(STORAGE_KEY, sub);
    setCurrentUser(user);
  }

  function logout() {
    localStorage.removeItem(STORAGE_KEY);
    setCurrentUser(null);
  }

  const getAccessTokenSilently = useCallback((): Promise<string> => {
    return Promise.resolve(currentUserRef.current?.sub ?? '');
  }, []);

  const value: DevAuthValue = {
    isAuthenticated: currentUser !== null,
    isLoading: false,
    user: currentUser ? { name: currentUser.displayName, email: currentUser.email } : null,
    login,
    logout,
    getAccessTokenSilently,
  };

  return (
    <DevAuthContext.Provider value={value}>
      {children}
    </DevAuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useDevAuth(): DevAuthValue {
  const ctx = useContext(DevAuthContext);
  if (!ctx) throw new Error('useDevAuth must be inside DevAuthProvider');
  return ctx;
}
