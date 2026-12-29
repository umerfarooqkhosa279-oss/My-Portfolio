import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from '../lib/cloudflare';
type User = { id: string; email: string };
type AuthContextValue = {
  user: User | null; loading: boolean;
  signIn: (usernameOrEmail: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
};
const AuthContext = createContext<AuthContextValue | null>(null);
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading,setLoading] = useState(true);
  useEffect(()=> { api('auth/session').then(r=>setUser(r.user || null)).catch(()=>setUser(null)).finally(()=>setLoading(false)); },[]);
  const signIn = async (usernameOrEmail:string,password:string) => {
    const result = await api('auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({usernameOrEmail,password})});
    setUser(result.user);
  };
  const signOut = async () => { await api('auth/logout',{method:'POST'}); setUser(null); };
  const value=useMemo(()=>({user,loading,signIn,signOut}),[user,loading]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
export function useAuth() {
 const ctx=useContext(AuthContext); if(!ctx) throw new Error('useAuth must be used inside AuthProvider'); return ctx;
}
