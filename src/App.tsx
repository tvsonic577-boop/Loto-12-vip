import { Component, ReactNode, useState, useEffect, useCallback, useRef, FormEvent } from 'react';
import { 
  auth, db, signInWithGoogle, signOut,
  createUserWithEmailAndPassword, signInWithEmailAndPassword,
  onSnapshot, collection, query, where, limit, addDoc, updateDoc, 
  serverTimestamp, doc, setDoc, getDoc, writeBatch, deleteDoc, getDocs, increment,
  handleFirestoreError, OperationType
} from './lib/firebase';
import { onAuthStateChanged, User } from 'firebase/auth';
import { UserProfile, Bet, GameState, BetStatus } from './types';
import { 
  Trophy, User as UserIcon, LogOut, CheckCircle2, XCircle, 
  Loader2, ShieldCheck, Clock, Ticket, Info, Wallet,
  Calendar, History, Send, CheckCircle, Trash2, Trash, RefreshCw,
  PlusCircle, Target, ArrowUpCircle, Clover, Copy, QrCode, ExternalLink, Check
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const VALOR_APOSTA = 10.00;
const formatBRL = (value: number) =>
  value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const TOTAL_NUMBERS = 25;
const NUMBERS_TO_PICK = 15;
const MIN_HITS_TO_WIN = 12;
const ADMIN_EMAIL = 'tvsonic577@gmail.com';

class CheckoutErrorBoundary extends Component<
  { children: ReactNode; onBack: () => void; onRetry: () => void },
  { hasError: boolean; message: string }
> {
  declare props: { children: ReactNode; onBack: () => void; onRetry: () => void };
  declare setState: (state: { hasError: boolean; message: string }) => void;
  state = { hasError: false, message: '' };

  constructor(props: { children: ReactNode; onBack: () => void; onRetry: () => void }) {
    super(props);
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Erro inesperado ao abrir o PIX.' };
  }

  componentDidCatch(error: Error) {
    console.error('Checkout render error:', error?.message || error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="space-y-6 py-8 text-center">
          <div className="bg-red-500/10 border border-red-500/30 rounded-3xl p-6 space-y-2">
            <h3 className="text-white font-black text-lg">Não foi possível exibir o PIX</h3>
            <p className="text-red-300/80 text-xs">{this.state.message}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              this.setState({ hasError: false, message: '' });
              this.props.onRetry();
            }}
            className="w-full h-14 bg-indigo-500 text-white font-black rounded-2xl active:scale-95 transition-all"
          >
            TENTAR NOVAMENTE
          </button>
          <button
            type="button"
            onClick={() => {
              this.setState({ hasError: false, message: '' });
              this.props.onBack();
            }}
            className="w-full h-12 border border-white/10 text-white/70 font-bold rounded-2xl active:scale-95 transition-all"
          >
            VOLTAR PARA MINHAS APOSTAS
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [gameState, setGameState] = useState<GameState | null>(null);
  const [loading, setLoading] = useState(true);
  const [myBets, setMyBets] = useState<Bet[]>([]);
  const [view, setView] = useState<'home' | 'bet' | 'history' | 'rules' | 'admin' | 'checkout'>('home');
  const [selectedNumbers, setSelectedNumbers] = useState<number[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  
  // Auth Form State
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [loginCpf, setLoginCpf] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [regName, setRegName] = useState('');
  const [regCpf, setRegCpf] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regPassword, setRegPassword] = useState('');

  const [cpfInput, setCpfInput] = useState('');
  const [whatsappInput, setWhatsappInput] = useState('');
  const [needsProfile, setNeedsProfile] = useState(false);
  const [selectedBetForCheckout, setSelectedBetForCheckout] = useState<Bet | null>(null);

  // Mercado Pago PIX Checkout State
  const [checkoutPaymentId, setCheckoutPaymentId] = useState<string | null>(null);
  const [checkoutQrCode, setCheckoutQrCode] = useState<string>('');
  const [checkoutQrCodeBase64, setCheckoutQrCodeBase64] = useState<string>('');
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [checkoutPaid, setCheckoutPaid] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [isSimulatingSuccess, setIsSimulatingSuccess] = useState(false);
  const activatingBetIdsRef = useRef<Set<string>>(new Set());
  const mainRef = useRef<HTMLElement>(null);

  const cpfToEmail = (cpf: string) => `${cpf.replace(/\D/g, '')}@loteriavip.com`;

  const resetCheckoutState = useCallback(() => {
    setCheckoutPaymentId(null);
    setCheckoutQrCode('');
    setCheckoutQrCodeBase64('');
    setCheckoutLoading(false);
    setCheckoutPaid(false);
    setPaymentError(null);
    setCopied(false);
    setIsSimulatingSuccess(false);
  }, []);

  const handleStartCheckout = useCallback((bet: Bet) => {
    resetCheckoutState();
    setSelectedBetForCheckout(bet);
    if (bet.status === 'active') {
      setCheckoutPaid(true);
    }
    setView('checkout');
    requestAnimationFrame(() => {
      mainRef.current?.scrollTo({ top: 0, behavior: 'auto' });
    });
  }, [resetCheckoutState]);

  const initiatePayment = useCallback(async (bet: Bet) => {
    if (!bet?.id) return;
    setCheckoutLoading(true);
    setPaymentError(null);
    try {
      const response = await fetch('/api/create-payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          betId: bet.id,
          description: `Aposta Loto 12 VIP - Série ${bet.serial}`,
          email: user?.email || 'cliente@loto12vip.com.br',
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data?.error || 'Não foi possível gerar o QR Code PIX.');
      }
      if (!data?.id) {
        throw new Error('Resposta inválida do serviço de pagamento.');
      }
      setCheckoutPaymentId(String(data.id));
      setCheckoutQrCode(String(data.qr_code || ''));
      setCheckoutQrCodeBase64(String(data.qr_code_base64 || ''));
      if (data.status === 'approved') {
        setCheckoutPaid(true);
      }
    } catch (err: any) {
      console.error('Erro ao iniciar pagamento PIX:', err?.message || err);
      setPaymentError(err?.message || 'Erro ao gerar cobrança PIX. Tente novamente.');
    } finally {
      setCheckoutLoading(false);
    }
  }, [user]);

  const activateBetWithPool = useCallback(async (betId: string, paymentId: string) => {
    if (!betId || !paymentId || activatingBetIdsRef.current.has(betId)) return;
    activatingBetIdsRef.current.add(betId);
    try {
      const betRef = doc(db, 'bets', betId);
      const betSnap = await getDoc(betRef);
      if (!betSnap.exists()) return;

      const betData = betSnap.data() as Bet;
      if (betData.status === 'active') {
        setCheckoutPaid(true);
        setSelectedBetForCheckout((prev) => (prev?.id === betId ? { ...prev, status: 'active', paymentId } : prev));
        return;
      }

      const stateRef = doc(db, 'system', 'state');
      const stateSnap = await getDoc(stateRef);
      const currentPool = stateSnap.exists() ? Number(stateSnap.data()?.currentPool || 0) : 0;
      const newPool = Number((currentPool + VALOR_APOSTA).toFixed(2));

      const batch = writeBatch(db);
      batch.update(betRef, {
        status: 'active',
        paymentId,
        paidAt: serverTimestamp(),
      });
      if (stateSnap.exists()) {
        batch.update(stateRef, {
          currentPool: newPool,
          lastActivatedBetId: betId,
        });
      }
      await batch.commit();

      setCheckoutPaid(true);
      setSelectedBetForCheckout((prev) => (prev?.id === betId ? { ...prev, status: 'active', paymentId } : prev));
    } catch (err) {
      console.error('Erro ao ativar aposta após pagamento:', err);
      handleFirestoreError(err, OperationType.WRITE, `bets/${betId}`);
    } finally {
      activatingBetIdsRef.current.delete(betId);
    }
  }, []);

  // Auto-generate PIX when entering checkout for a pending bet
  useEffect(() => {
    if (
      view === 'checkout' &&
      selectedBetForCheckout?.id &&
      selectedBetForCheckout.status === 'pending' &&
      !checkoutPaymentId &&
      !checkoutLoading &&
      !checkoutPaid &&
      !paymentError
    ) {
      initiatePayment(selectedBetForCheckout);
    }
  }, [view, selectedBetForCheckout, checkoutPaymentId, checkoutLoading, checkoutPaid, paymentError, initiatePayment]);

  // Poll Mercado Pago status while awaiting payment
  useEffect(() => {
    if (view !== 'checkout' || !checkoutPaymentId || checkoutPaid || !selectedBetForCheckout?.id) return;

    let cancelled = false;
    const betId = selectedBetForCheckout.id;
    const checkStatus = async () => {
      try {
        const res = await fetch(`/api/payment-status/${encodeURIComponent(checkoutPaymentId)}`);
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && data?.status === 'approved') {
          await activateBetWithPool(betId, checkoutPaymentId);
        }
      } catch (err) {
        console.error('Erro ao verificar status PIX:', err);
      }
    };

    const interval = setInterval(checkStatus, 4000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [view, checkoutPaymentId, checkoutPaid, selectedBetForCheckout, activateBetWithPool]);

  const handleSimulatePaymentSuccess = async () => {
    if (!checkoutPaymentId || !checkoutPaymentId.startsWith('mock_') || !selectedBetForCheckout?.id) return;
    setIsSimulatingSuccess(true);
    try {
      const res = await fetch(`/api/simulate-payment-success/${encodeURIComponent(checkoutPaymentId)}`, {
        method: 'POST',
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error || 'Falha ao simular pagamento.');
      }
      await activateBetWithPool(selectedBetForCheckout.id, checkoutPaymentId);
    } catch (err: any) {
      alert(err?.message || 'Erro ao simular confirmação de pagamento.');
    } finally {
      setIsSimulatingSuccess(false);
    }
  };

  const handleCopyToClipboard = async (text: string) => {
    if (!text) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      alert('Não foi possível copiar automaticamente. Selecione e copie o código.');
    }
  };

  const handleGoogleSignIn = async () => {
    try {
      await signInWithGoogle();
    } catch (err: any) {
      if (err?.code === 'auth/popup-closed-by-user' || err?.code === 'auth/cancelled-popup-request') {
        return;
      }
      console.error('Erro no login com Google:', err?.code || err?.message);
      alert('Não foi possível entrar com o Google. Tente novamente.');
    }
  };

  const handleCpfLogin = async (e: FormEvent) => {
    e.preventDefault();
    if (loginCpf.length < 11 || loginPassword.length < 6) {
      alert('CPF ou Senha inválidos.');
      return;
    }
    setIsSubmitting(true);
    try {
      await signInWithEmailAndPassword(auth, cpfToEmail(loginCpf), loginPassword);
    } catch (err: any) {
      console.error(err);
      if (err?.code === 'auth/user-not-found' || err?.code === 'auth/wrong-password' || err?.code === 'auth/invalid-credential') {
        alert('CPF ou senha incorretos.');
      } else {
        alert('Erro ao entrar. Verifique sua conexão.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCpfRegister = async (e: FormEvent) => {
    e.preventDefault();
    if (regName.trim().length < 3) return alert('Nome muito curto');
    if (regCpf.length < 11) return alert('CPF inválido');
    if (regPhone.length < 10) return alert('Telefone inválido');
    if (regPassword.length < 6) return alert('A senha precisa ter no mínimo 6 caracteres');

    setIsSubmitting(true);
    try {
      const email = cpfToEmail(regCpf);
      const userCredential = await createUserWithEmailAndPassword(auth, email, regPassword);
      const u = userCredential.user;

      const newProfile: UserProfile = {
        userId: u.uid,
        name: regName.trim().slice(0, 120),
        email,
        role: 'user',
        cpf: regCpf.replace(/\D/g, '').slice(0, 11),
        whatsapp: regPhone.replace(/\D/g, '').slice(0, 15),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'users', u.uid), newProfile);
      setProfile(newProfile);
    } catch (err: any) {
      console.error(err);
      if (err?.code === 'auth/email-already-in-use') {
        alert('Este CPF já está cadastrado.');
      } else if (err?.code === 'auth/operation-not-allowed') {
        alert('Cadastro por CPF indisponível no momento. Use Entrar com Google.');
      } else {
        alert('Erro ao cadastrar. Verifique sua conexão.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  // 1. Auth & Profile
  useEffect(() => {
    let profileUnsub: (() => void) | null = null;
    const authUnsub = onAuthStateChanged(auth, async (u) => {
      if (profileUnsub) {
        profileUnsub();
        profileUnsub = null;
      }

      setUser(u);
      if (u) {
        if (u.email?.toLowerCase() === ADMIN_EMAIL && u.emailVerified) {
          try {
            const uRef = doc(db, 'users', u.uid);
            const uSnap = await getDoc(uRef);
            if (!uSnap.exists()) {
              await setDoc(uRef, {
                userId: u.uid,
                name: (u.displayName || 'Admin').slice(0, 120),
                email: u.email,
                role: 'admin',
                updatedAt: serverTimestamp(),
              });
            } else if (uSnap.data().role !== 'admin') {
              await updateDoc(uRef, { role: 'admin' });
            }
          } catch (err) {
            console.error('Erro ao verificar perfil admin:', err);
          }
        }

        profileUnsub = onSnapshot(
          doc(db, 'users', u.uid),
          (snap) => {
            if (snap.exists()) {
              const data = snap.data() as UserProfile;
              setProfile(data);
              setNeedsProfile(!data.cpf || !data.whatsapp);
            } else {
              setNeedsProfile(true);
            }
          },
          (err) => {
            console.error('Erro ao carregar perfil:', err);
          }
        );
      } else {
        setProfile(null);
        setMyBets([]);
        setNeedsProfile(false);
        resetCheckoutState();
        setSelectedBetForCheckout(null);
        setView('home');
        setLoading(false);
      }
    });
    return () => {
      authUnsub();
      if (profileUnsub) profileUnsub();
    };
  }, [resetCheckoutState]);

  const handleProfileSubmit = async () => {
    if (!user || cpfInput.length < 11 || whatsappInput.length < 10) return;
    setIsSubmitting(true);
    try {
      const isVerifiedAdmin = user.email?.toLowerCase() === ADMIN_EMAIL && user.emailVerified;
      const role = isVerifiedAdmin ? 'admin' : 'user';
      const newProfile: UserProfile = {
        userId: user.uid,
        name: (user.displayName || 'Usuário').slice(0, 120),
        email: (user.email || '').slice(0, 180),
        ...(user.photoURL ? { photoURL: user.photoURL.slice(0, 500) } : {}),
        role,
        cpf: cpfInput.replace(/\D/g, '').slice(0, 11),
        whatsapp: whatsappInput.replace(/\D/g, '').slice(0, 15),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'users', user.uid), newProfile);
      setProfile(newProfile);
      setNeedsProfile(false);
    } catch (e) {
      console.error(e);
      alert('Erro ao salvar perfil.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLogoClick = () => {
    setView('home');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const deleteBet = async (betId: string) => {
    if (!confirm('Deseja excluir esta aposta pendente?')) return;
    try {
      await deleteDoc(doc(db, 'bets', betId));
    } catch (e) {
      console.error('Erro ao excluir aposta:', e);
      alert('Erro ao excluir aposta.');
    }
  };

  // 2. Global Game State
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'system', 'state'),
      (snap) => {
        if (snap.exists()) {
          setGameState(snap.data() as GameState);
        } else {
          setGameState({
            accumulatedPrize: 0,
            currentPool: 0,
            roundNumber: 1,
            updatedAt: new Date(),
          });
        }
        setLoading(false);
      },
      (err) => {
        console.error('Firebase State Error:', err);
        setGameState({
          accumulatedPrize: 0,
          currentPool: 0,
          roundNumber: 1,
          updatedAt: new Date(),
        });
        setLoading(false);
      }
    );
    return () => unsub();
  }, []);

  const totalPrize = (gameState?.accumulatedPrize || 0) + (gameState?.currentPool || 0) * 0.8;

  const handleSupportClick = () => {
    window.open('https://wa.me/5562996346075?text=Olá, preciso de suporte com a Loto 12 VIP', '_blank', 'noopener,noreferrer');
  };

  // 3. User Bets
  useEffect(() => {
    if (!user) return;
    const q = query(
      collection(db, 'bets'),
      where('userId', '==', user.uid),
      limit(100)
    );
    return onSnapshot(
      q,
      (snap) => {
        setMyBets(snap.docs.map((d) => ({ id: d.id, ...d.data() } as Bet)));
      },
      (err) => {
        console.error('Erro ao carregar apostas:', err);
      }
    );
  }, [user]);

  const toggleNumber = (n: number) => {
    if (selectedNumbers.includes(n)) {
      setSelectedNumbers(prev => prev.filter(x => x !== n));
    } else if (selectedNumbers.length < NUMBERS_TO_PICK) {
      setSelectedNumbers(prev => [...prev, n].sort((a, b) => a - b));
    }
  };

  const getTime = (val: any) => {
    if (!val) return 0;
    if (typeof val === 'number') return val;
    if (typeof val === 'string') return new Date(val).getTime();
    if (typeof val.toMillis === 'function') return val.toMillis();
    if (val.seconds) return val.seconds * 1000;
    return 0;
  };

  const handlePlaceBet = async () => {
    if (!user || selectedNumbers.length !== NUMBERS_TO_PICK || !gameState) return;
    setIsSubmitting(true);
    
    const resolvedName = (profile?.name || user.displayName || 'Usuário').slice(0, 120);
    const userSnapshot = { uid: user.uid, displayName: resolvedName };
    const currentSelectedNumbers = [...selectedNumbers];
    const currentRound = gameState.roundNumber;
    
    try {
      const serial = `L12-${Date.now().toString().slice(-6)}-${Math.random().toString(36).substring(2, 5).toUpperCase()}`;
      
      const betForDb = {
        serial,
        userId: userSnapshot.uid,
        userName: userSnapshot.displayName,
        numbers: currentSelectedNumbers,
        status: 'pending' as BetStatus,
        round: currentRound,
        createdAt: serverTimestamp()
      };
      
      const docRef = await addDoc(collection(db, 'bets'), betForDb);
      
      const cleanBet: Bet = {
        id: docRef.id,
        serial,
        userId: userSnapshot.uid,
        userName: userSnapshot.displayName,
        numbers: currentSelectedNumbers,
        status: 'pending' as BetStatus,
        round: currentRound,
        createdAt: Date.now()
      };

      setSelectedNumbers([]);
      setIsSubmitting(false);
      handleStartCheckout(cleanBet);

    } catch (e: any) {
      console.error("ERROR PLACING BET:", e?.message || "Unknown error");
      setIsSubmitting(false);
      alert('Erro ao enviar aposta. Por favor, verifique sua conexão e tente novamente.');
    }
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[#0a0a0c]">
        <Loader2 className="animate-spin text-indigo-500" size={48} />
      </div>
    );
  }

  if (!user || needsProfile) {
    return (
      <div className="flex-1 flex flex-col items-center justify-start p-6 bg-[#0a0a0c] relative overflow-y-auto no-scrollbar w-full min-h-screen">
        <div className="fixed top-0 left-0 w-full h-full pointer-events-none">
          <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] bg-indigo-500/20 blur-[120px] rounded-full" />
          <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] bg-purple-500/20 blur-[120px] rounded-full" />
        </div>
        
        <motion.div 
          initial={{ y: 20, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          className="relative z-10 text-center w-full max-w-sm my-auto py-8"
        >
          <div className="w-20 h-20 bg-amber-500/10 border border-amber-500/40 rounded-3xl flex items-center justify-center mb-8 mx-auto shadow-[0_0_30px_rgba(251,191,36,0.2)]">
            <Clover className="text-[#FFD700] fill-[#FFD700]/10 drop-shadow-[0_0_15px_rgba(255,215,0,0.5)]" size={44} />
          </div>

          {!user ? (
            <div className="w-full">
              <h1 className="text-4xl font-black text-white mb-2 tracking-tighter">LOTO 12 VIP</h1>
              <p className="text-indigo-200/60 mb-8 text-base font-medium">
                {authMode === 'login' ? 'Entre para fazer suas apostas' : 'Cadastre-se e comece a ganhar'}
              </p>

              <div className="bg-white/5 border border-white/10 p-6 rounded-3xl backdrop-blur-xl space-y-4">
                {authMode === 'login' ? (
                  <form onSubmit={handleCpfLogin} className="space-y-4">
                    <div className="text-left space-y-2">
                       <label className="text-[10px] text-white/40 font-bold uppercase tracking-widest pl-2">Seu CPF</label>
                       <input 
                        type="text"
                        placeholder="000.000.000-00"
                        value={loginCpf}
                        onChange={(e) => setLoginCpf(e.target.value.replace(/\D/g, '').slice(0, 11))}
                        className="w-full h-14 bg-white/5 border border-white/10 rounded-2xl px-5 text-white font-medium focus:border-amber-500/50 outline-none transition-all"
                        disabled={isSubmitting}
                        required
                       />
                    </div>
                    <div className="text-left space-y-2">
                       <label className="text-[10px] text-white/40 font-bold uppercase tracking-widest pl-2">Sua Senha</label>
                       <input 
                        type="password"
                        placeholder="••••••••"
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        className="w-full h-14 bg-white/5 border border-white/10 rounded-2xl px-5 text-white font-medium focus:border-amber-500/50 outline-none transition-all"
                        disabled={isSubmitting}
                        required
                       />
                    </div>
                    <button 
                      type="submit"
                      disabled={isSubmitting}
                      className="w-full h-16 bg-[#FFD700] text-black font-black rounded-2xl flex items-center justify-center gap-3 active:scale-95 transition-all shadow-xl shadow-amber-500/20 disabled:opacity-50"
                    >
                      {isSubmitting ? <Loader2 className="animate-spin" /> : 'ENTRAR NO SISTEMA'}
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleCpfRegister} className="space-y-3">
                    <div className="text-left space-y-1">
                       <label className="text-[10px] text-white/40 font-bold uppercase tracking-widest pl-2">Nome Completo</label>
                       <input 
                        type="text"
                        placeholder="Como no seu RG"
                        value={regName}
                        onChange={(e) => setRegName(e.target.value)}
                        className="w-full h-12 bg-white/5 border border-white/10 rounded-2xl px-5 text-white text-sm font-medium focus:border-amber-500/50 outline-none transition-all"
                        disabled={isSubmitting}
                        required
                       />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="text-left space-y-1">
                        <label className="text-[10px] text-white/40 font-bold uppercase tracking-widest pl-2">CPF</label>
                        <input 
                          type="text"
                          placeholder="000.000.000-00"
                          value={regCpf}
                          onChange={(e) => setRegCpf(e.target.value.replace(/\D/g, '').slice(0, 11))}
                          className="w-full h-12 bg-white/5 border border-white/10 rounded-2xl px-4 text-white text-sm font-medium focus:border-amber-500/50 outline-none transition-all"
                          disabled={isSubmitting}
                          required
                        />
                      </div>
                      <div className="text-left space-y-1">
                        <label className="text-[10px] text-white/40 font-bold uppercase tracking-widest pl-2">WhatsApp</label>
                        <input 
                          type="text"
                          placeholder="(00) 00000-0000"
                          value={regPhone}
                          onChange={(e) => setRegPhone(e.target.value.replace(/\D/g, '').slice(0, 11))}
                          className="w-full h-12 bg-white/5 border border-white/10 rounded-2xl px-4 text-white text-sm font-medium focus:border-amber-500/50 outline-none transition-all"
                          disabled={isSubmitting}
                          required
                        />
                      </div>
                    </div>
                    <div className="text-left space-y-1">
                       <label className="text-[10px] text-white/40 font-bold uppercase tracking-widest pl-2">Senha de Acesso</label>
                       <input 
                        type="password"
                        placeholder="Mínimo 6 caracteres"
                        value={regPassword}
                        onChange={(e) => setRegPassword(e.target.value)}
                        className="w-full h-12 bg-white/5 border border-white/10 rounded-2xl px-5 text-white text-sm font-medium focus:border-amber-500/50 outline-none transition-all"
                        disabled={isSubmitting}
                        required
                       />
                    </div>
                    <button 
                      type="submit"
                      disabled={isSubmitting}
                      className="w-full h-14 bg-[#FFD700] text-black font-black rounded-2xl flex items-center justify-center gap-3 active:scale-95 transition-all shadow-xl shadow-amber-500/20 mt-2 disabled:opacity-50"
                    >
                      {isSubmitting ? <Loader2 className="animate-spin" /> : 'CRIAR MINHA CONTA'}
                    </button>
                  </form>
                )}
              </div>

              <div className="mt-8">
                <button 
                  onClick={() => setAuthMode(authMode === 'login' ? 'register' : 'login')}
                  className="text-white/60 font-bold text-sm tracking-wide uppercase px-6 py-3 rounded-2xl border border-white/5 active:bg-white/5"
                >
                  {authMode === 'login' ? 'Não tem conta? CADASTRE-SE' : 'Já tem conta? FAÇA LOGIN'}
                </button>
              </div>

              <div className="mt-6 flex flex-col items-center gap-4">
                <div className="flex items-center gap-4 w-full">
                  <div className="h-[1px] bg-white/10 flex-1"></div>
                  <span className="text-[10px] text-white/20 font-black uppercase tracking-[0.2em]">ou se preferir</span>
                  <div className="h-[1px] bg-white/10 flex-1"></div>
                </div>
                
                <button 
                  type="button"
                  onClick={handleGoogleSignIn}
                  className="w-full h-14 bg-white/5 text-white/80 border border-white/10 font-bold rounded-2xl flex items-center justify-center gap-3 active:scale-95 transition-all"
                >
                  <img src="https://www.google.com/favicon.ico" className="w-5 h-5 opacity-80" alt="google" />
                  ENTRAR COM GOOGLE
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              <h1 className="text-3xl font-black text-white tracking-tighter">COMPLETE SEU PERFIL</h1>
              <p className="text-white/40 text-sm font-medium">Precisamos dos seus dados para identificação e contato de ganhadores.</p>
              
              <div className="space-y-4">
                <input 
                  type="number"
                  placeholder="Seu CPF (Somente números)"
                  value={cpfInput}
                  onChange={(e) => setCpfInput(e.target.value.slice(0, 11))}
                  className="w-full h-14 bg-white/5 border border-white/10 rounded-2xl px-6 text-white font-bold outline-none focus:border-indigo-500/50"
                />
                <input 
                  type="tel"
                  placeholder="WhatsApp (Ex: 62999999999)"
                  value={whatsappInput}
                  onChange={(e) => setWhatsappInput(e.target.value.replace(/\D/g, ''))}
                  className="w-full h-14 bg-white/5 border border-white/10 rounded-2xl px-6 text-white font-bold outline-none focus:border-indigo-500/50"
                />
                <button 
                  disabled={cpfInput.length < 11 || whatsappInput.length < 10 || isSubmitting}
                  onClick={handleProfileSubmit}
                  className="w-full h-16 bg-indigo-500 disabled:opacity-50 text-white font-black rounded-2xl active:scale-95 transition-all shadow-lg shadow-indigo-500/20"
                >
                  {isSubmitting ? <Loader2 className="animate-spin mx-auto" /> : "SALVAR E CONTINUAR"}
                </button>
              </div>
            </div>
          )}
        </motion.div>
      </div>
    );
  }

  const renderHome = () => (
    <div className="space-y-6">
      {/* Prize Card */}
      <motion.div 
        initial={{ scale: 0.9, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        className="relative overflow-hidden p-8 rounded-[2.5rem] bg-gradient-to-br from-indigo-600 via-indigo-700 to-purple-800 shadow-2xl shadow-indigo-500/20 border border-white/20"
      >
        <div className="absolute top-0 right-0 p-4 opacity-10">
          <Trophy size={120} />
        </div>
        <h3 className="text-indigo-200 text-xs font-black uppercase tracking-[0.2em] mb-2 flex items-center gap-2">
          <Trophy size={14} className="animate-pulse" /> PRÊMIO ESTIMADO TOTAL
        </h3>
        <div className="text-5xl font-black text-white mb-6">
          R$ {totalPrize.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
        </div>
        <div className="flex gap-4">
          <div className="bg-white/10 backdrop-blur-md rounded-2xl px-4 py-2 border border-white/10">
            <div className="text-[10px] text-white/50 uppercase font-bold tracking-wider">Acumulado</div>
            <div className="text-white font-bold leading-none">R$ {(gameState?.accumulatedPrize || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</div>
          </div>
          <div className="bg-white/10 backdrop-blur-md rounded-2xl px-4 py-2 border border-white/10">
            <div className="text-[10px] text-white/50 uppercase font-bold tracking-wider">Rodada</div>
            <div className="text-white font-bold leading-none">#{gameState?.roundNumber || 1}</div>
          </div>
        </div>
      </motion.div>

      {/* Draw Schedule Description */}
      <div className="bg-[#141418] border border-white/10 rounded-3xl p-5 flex items-start gap-4">
        <div className="w-11 h-11 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 shrink-0">
          <Calendar size={20} />
        </div>
        <div className="space-y-1">
          <h4 className="text-white font-black text-xs uppercase tracking-widest">
            Sorteios: Segunda e Quinta-feira
          </h4>
          <p className="text-white/60 text-xs leading-relaxed">
            Todos os nossos sorteios acontecem semanalmente, toda <span className="text-white font-bold">segunda</span> e <span className="text-white font-bold">quinta-feira</span>, com total transparência e apuração baseada nos números oficiais da <span className="text-amber-300 font-bold">Lotofácil da Caixa</span>.
          </p>
        </div>
      </div>

      {/* Actions */}
      <div className="grid grid-cols-1 gap-4">
        <button 
          onClick={() => setView('bet')}
          className="group w-full h-20 bg-[#141418] hover:bg-[#1a1a20] border border-white/5 rounded-3xl flex items-center px-6 gap-4 transition-all active:scale-[0.98]"
        >
          <div className="w-12 h-12 bg-indigo-500/10 rounded-2xl flex items-center justify-center group-hover:bg-indigo-500 group-hover:text-white text-indigo-400 transition-colors">
            <PlusCircle size={24} />
          </div>
          <div className="text-left">
            <div className="text-white font-black">FAZER NOVA APOSTA</div>
            <div className="text-white/40 text-[10px] font-bold uppercase tracking-widest">Apenas R$ {formatBRL(VALOR_APOSTA)}</div>
          </div>
        </button>

        <div className="grid grid-cols-2 gap-4">
          <button 
            onClick={() => setView('history')}
            className="p-6 bg-[#141418] hover:bg-[#1a1a20] border border-white/5 rounded-3xl flex flex-col items-center gap-2 transition-all active:scale-[0.98]"
          >
            <Ticket size={24} className="text-purple-400" />
            <span className="text-[10px] font-black tracking-widest text-white/60">MINHAS APOSTAS</span>
          </button>
          <button 
            onClick={() => setView('rules')}
            className="p-6 bg-[#141418] hover:bg-[#1a1a20] border border-white/5 rounded-3xl flex flex-col items-center gap-2 transition-all active:scale-[0.98]"
          >
            <Info size={24} className="text-amber-400" />
            <span className="text-[10px] font-black tracking-widest text-white/60">REGRAS DO JOGO</span>
          </button>
        </div>
      </div>

      {/* Results History (Quick View) */}
      <div className="space-y-4">
        <h4 className="text-xs font-black text-white/40 uppercase tracking-widest px-2">Último Sorteio</h4>
        {Array.isArray(gameState?.lastDrawResult) && gameState.lastDrawResult.length > 0 ? (
          <div className="bg-[#141418] rounded-3xl p-6 border border-white/5">
            <div className="flex flex-wrap justify-center gap-2">
              {gameState.lastDrawResult.map(n => (
                <div key={n} className="w-8 h-8 rounded-full bg-indigo-500/20 border border-indigo-500/40 flex items-center justify-center text-xs font-bold text-white shadow-lg">
                  {n}
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="bg-[#141418] rounded-3xl p-8 border border-white/5 text-center">
            <p className="text-white/30 text-sm font-medium italic">Nenhum sorteio realizado ainda</p>
          </div>
        )}
      </div>
    </div>
  );

  const renderBet = () => (
    <div className="space-y-8 h-full flex flex-col overflow-hidden">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-black text-white">Novo Bilhete</h2>
        <div className="flex items-center gap-2 glass-card px-4 py-2 rounded-2xl border border-white/10">
          <span className={cn(
            "text-xs font-black",
            selectedNumbers.length === NUMBERS_TO_PICK ? "text-emerald-400" : "text-white/40"
          )}>
            {selectedNumbers.length}/{NUMBERS_TO_PICK}
          </span>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-1 no-scrollbar">
        <p className="text-white/40 text-sm mb-6 font-medium italic">Selecione exatamente 15 números para participar:</p>
        <div className="grid grid-cols-5 gap-3 pb-8">
          {Array.from({ length: TOTAL_NUMBERS }, (_, i) => i + 1).map(num => {
            const isSelected = selectedNumbers.includes(num);
            return (
              <button
                key={num}
                onClick={() => toggleNumber(num)}
                className={cn(
                  "aspect-square rounded-2xl flex items-center justify-center text-lg font-black transition-all transform active:scale-90 border shadow-lg",
                  isSelected 
                    ? "bg-indigo-600 border-indigo-400 text-white shadow-indigo-500/30 scale-105" 
                    : "bg-[#141418] border-white/5 text-white/50 hover:border-white/20"
                )}
              >
                {num}
              </button>
            );
          })}
        </div>
      </div>

      <div className="pt-4 border-t border-white/5 space-y-4 bg-[#0a0a0c] z-10">
        <button 
          type="button"
          disabled={selectedNumbers.length !== NUMBERS_TO_PICK || isSubmitting}
          onClick={handlePlaceBet}
          className="w-full h-16 bg-emerald-500 disabled:bg-white/5 disabled:text-white/20 text-white font-black rounded-2xl active:scale-95 transition-all shadow-xl shadow-emerald-500/20 flex items-center justify-center gap-2"
        >
          {isSubmitting ? (
            <span className="flex items-center justify-center gap-2">
              <Loader2 className="animate-spin" size={20} />
              <span>GERANDO PIX...</span>
            </span>
          ) : (
            <span>CONFIRMAR APOSTA • R$ {formatBRL(VALOR_APOSTA)}</span>
          )}
        </button>
        <button type="button" onClick={() => setView('home')} className="w-full h-12 text-white/40 font-bold hover:text-white transition-colors">
          <span>CANCELAR</span>
        </button>
      </div>
    </div>
  );

  const renderHistory = () => (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-black text-white">Minhas Apostas</h2>
        <button onClick={() => setView('bet')} className="text-[10px] font-black text-indigo-400 bg-indigo-500/10 px-4 py-2 rounded-xl">NOVA APOSTA</button>
      </div>
      <div className="space-y-4 pb-20">
        {myBets.length === 0 ? (
          <div className="bg-[#141418] rounded-3xl p-12 text-center border border-white/5">
            <Ticket size={48} className="mx-auto text-white/10 mb-4" />
            <p className="text-white/40 font-medium">Você ainda não fez nenhuma aposta.</p>
          </div>
        ) : (
          [...myBets].sort((a, b) => getTime(b.createdAt) - getTime(a.createdAt)).map(bet => (
            <div key={bet.id} className="bg-[#141418] p-6 rounded-3xl border border-white/5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex flex-col">
                  <div className="flex items-center gap-2">
                    <History size={14} className="text-indigo-400" />
                    <span className="text-[10px] font-black text-white/40 tracking-widest leading-none">SÉRIE: {bet.serial}</span>
                  </div>
                  <span className="text-xs font-black text-white/60 mt-1">TICKET #{bet.id?.slice(-6).toUpperCase()}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className={cn(
                    "text-[10px] font-black px-3 py-1 rounded-lg uppercase tracking-wider flex items-center gap-1.5",
                    bet.status === 'pending' ? "bg-amber-500/10 text-amber-500 cursor-pointer" :
                    bet.status === 'active' ? "bg-indigo-500/10 text-indigo-400" :
                    bet.status === 'winner' ? "bg-emerald-500/10 text-emerald-400 font-black animate-pulse" :
                    "bg-red-500/10 text-red-500"
                  )}
                  onClick={() => {
                    if (bet.status === 'pending') {
                      handleStartCheckout(bet);
                    }
                  }}
                  >
                    {bet.status === 'pending' ? 'Pagar Agora' : 
                     bet.status === 'active' ? 'Ativo' : 
                     bet.status === 'winner' ? (
                       <>Ganhador! {gameState?.lastPrizePerWinner ? `(+R$ ${gameState.lastPrizePerWinner.toLocaleString('pt-BR', { minimumFractionDigits: 2 })})` : ''}</>
                     ) : 'Perdedor'}
                  </span>
                  {bet.status === 'pending' && bet.id && (
                    <button 
                      onClick={() => deleteBet(bet.id!)}
                      className="p-1.5 text-red-400/50 hover:text-red-500 transition-colors"
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {bet.numbers.map(n => (
                  <div key={n} className="w-7 h-7 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center text-[10px] font-bold text-white/80">
                    {n}
                  </div>
                ))}
              </div>
              {bet.hits !== undefined && (
                <div className="pt-2 border-t border-white/5 flex items-center justify-between">
                  <span className="text-xs text-white/40 font-medium">Total de Acertos:</span>
                  <span className="text-sm font-black text-indigo-400">{bet.hits} Acertos</span>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );

  const renderCheckout = () => {
    if (!selectedBetForCheckout) {
      return (
        <div className="space-y-6 py-8 text-center">
          <div className="bg-[#141418] rounded-[2.5rem] p-8 border border-white/5 space-y-4">
            <h2 className="text-2xl font-black text-white">Nenhuma aposta selecionada</h2>
            <p className="text-white/50 text-sm">Selecione uma aposta pendente para gerar o PIX.</p>
          </div>
          <button
            type="button"
            onClick={() => setView('history')}
            className="w-full h-14 bg-indigo-500 text-white font-black rounded-2xl active:scale-95 transition-all"
          >
            IR PARA MINHAS APOSTAS
          </button>
        </div>
      );
    }

    const isAlreadyPaid = checkoutPaid || selectedBetForCheckout.status === 'active';
    const isLoadingPix = checkoutLoading || (!checkoutPaymentId && !paymentError);
    const qrImageSrc = checkoutQrCodeBase64
      ? (checkoutQrCodeBase64.startsWith('data:')
          ? checkoutQrCodeBase64
          : `data:image/png;base64,${checkoutQrCodeBase64}`)
      : checkoutQrCode
        ? `https://api.qrserver.com/v1/create-qr-code/?size=260x260&data=${encodeURIComponent(checkoutQrCode)}`
        : '';

    return (
      <div className="space-y-6 pb-8">
        <div className="text-center">
          <div className={cn(
            "w-20 h-20 rounded-[2.5rem] flex items-center justify-center mx-auto mb-4 border",
            isAlreadyPaid
              ? "bg-emerald-500/10 border-emerald-500/30"
              : "bg-indigo-500/10 border-indigo-500/20"
          )}>
            {isAlreadyPaid ? (
              <CheckCircle2 className="text-emerald-400" size={36} />
            ) : (
              <QrCode className="text-indigo-400" size={32} />
            )}
          </div>
          <h2 className="text-3xl font-black text-white tracking-tighter">
            {isAlreadyPaid ? 'Pagamento Confirmado!' : 'Pagamento PIX'}
          </h2>
          <p className="text-white/40 text-sm">
            {isAlreadyPaid
              ? 'Sua aposta já está ativa e concorrendo nesta rodada.'
              : 'Escaneie o QR Code ou copie o código PIX para liberar seu jogo.'}
          </p>
        </div>

        <div className="bg-[#141418] rounded-[2.5rem] p-6 border border-white/5 space-y-6">
          <div className="flex justify-between items-center pb-5 border-b border-white/5">
            <div className="text-left">
              <div className="text-[10px] text-white/40 font-black uppercase tracking-widest">Valor do Jogo</div>
              <div className="text-2xl font-black text-white">R$ {formatBRL(VALOR_APOSTA)}</div>
            </div>
            <div className="text-right">
              <div className="text-[10px] text-white/40 font-black uppercase tracking-widest">Série</div>
              <div className="text-sm font-black text-indigo-400">{selectedBetForCheckout?.serial || '—'}</div>
            </div>
          </div>

          {isAlreadyPaid ? (
            <div className="space-y-4 text-center py-4">
              <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-3xl p-6 space-y-2">
                <p className="text-emerald-400 font-black text-sm uppercase tracking-wider">Bilhete Liberado</p>
                <p className="text-white/70 text-xs leading-relaxed">
                  Seu pagamento foi identificado com sucesso! Boa sorte na Rodada #{selectedBetForCheckout?.round || gameState?.roundNumber || 1}.
                </p>
                {(checkoutPaymentId || selectedBetForCheckout?.paymentId) && (
                  <p className="text-[10px] text-white/40 font-mono pt-1">
                    ID: {checkoutPaymentId || selectedBetForCheckout?.paymentId}
                  </p>
                )}
              </div>
              <button
                onClick={() => {
                  resetCheckoutState();
                  setView('history');
                }}
                className="w-full h-14 bg-emerald-500 text-white font-black rounded-2xl active:scale-95 transition-all"
              >
                VER MINHAS APOSTAS
              </button>
              <button
                onClick={() => {
                  resetCheckoutState();
                  setView('bet');
                }}
                className="w-full h-12 border border-white/10 text-white/70 font-bold rounded-2xl active:scale-95 transition-all"
              >
                FAZER OUTRA APOSTA
              </button>
            </div>
          ) : isLoadingPix ? (
            <div className="py-12 flex flex-col items-center justify-center gap-4 text-center">
              <Loader2 className="animate-spin text-indigo-400" size={40} />
              <p className="text-white/60 text-sm font-medium">Gerando QR Code PIX seguro...</p>
            </div>
          ) : paymentError ? (
            <div className="py-6 space-y-4 text-center">
              <div className="bg-red-500/10 border border-red-500/20 rounded-3xl p-5">
                <p className="text-red-400 font-bold text-sm">{paymentError}</p>
              </div>
              <button
                onClick={() => selectedBetForCheckout && initiatePayment(selectedBetForCheckout)}
                className="w-full h-14 bg-indigo-500 text-white font-black rounded-2xl flex items-center justify-center gap-2 active:scale-95 transition-all"
              >
                <RefreshCw size={18} /> TENTAR NOVAMENTE
              </button>
            </div>
          ) : (
            <div className="space-y-5">
              {qrImageSrc && (
                <div className="bg-white p-4 rounded-3xl w-fit mx-auto shadow-xl">
                  <img
                    src={qrImageSrc}
                    alt="QR Code PIX Mercado Pago"
                    className="w-56 h-56 object-contain rounded-xl"
                  />
                </div>
              )}

              <div className="flex items-center justify-center gap-2 bg-amber-500/10 border border-amber-500/20 rounded-2xl px-4 py-3">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse" />
                <span className="text-amber-300 text-xs font-black uppercase tracking-wider">
                  Aguardando confirmação automática...
                </span>
              </div>

              {checkoutQrCode && (
                <div className="space-y-2">
                  <label className="text-[10px] text-white/40 font-black uppercase tracking-widest block pl-1">
                    PIX Copia e Cola
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      readOnly
                      value={checkoutQrCode}
                      className="flex-1 h-12 bg-white/5 border border-white/10 rounded-2xl px-4 text-white/70 text-xs font-mono outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleCopyToClipboard(checkoutQrCode)}
                      className={cn(
                        "h-12 px-4 rounded-2xl font-black text-xs flex items-center gap-1.5 shrink-0 transition-all active:scale-95",
                        copied ? "bg-emerald-500 text-white" : "bg-indigo-500 text-white"
                      )}
                    >
                      {copied ? <><Check size={16} /> COPIADO</> : <><Copy size={16} /> COPIAR</>}
                    </button>
                  </div>
                </div>
              )}

              {checkoutPaymentId && checkoutPaymentId.startsWith('mock_') && (
                <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-4 space-y-3 text-center">
                  <p className="text-[11px] text-amber-200 font-bold">
                    Ambiente de teste (token do Mercado Pago não configurado neste servidor).
                  </p>
                  <button
                    type="button"
                    disabled={isSimulatingSuccess}
                    onClick={handleSimulatePaymentSuccess}
                    className="w-full h-12 bg-amber-500 text-black font-black text-xs rounded-xl active:scale-95 transition-all disabled:opacity-50"
                  >
                    {isSimulatingSuccess ? 'CONFIRMANDO...' : 'SIMULAR PAGAMENTO APROVADO'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {!isAlreadyPaid && (
          <>
            <div className="bg-indigo-500/10 p-5 rounded-3xl border border-indigo-500/20 flex gap-3">
              <div className="text-indigo-400 shrink-0"><Info size={18} /></div>
              <p className="text-[11px] text-indigo-200/70 font-medium leading-relaxed">
                Assim que o PIX for pago no aplicativo do seu banco, esta tela identifica o pagamento automaticamente em poucos segundos e libera sua aposta.
              </p>
            </div>

            <button
              onClick={() => {
                resetCheckoutState();
                setView('history');
              }}
              className="w-full h-14 border border-white/10 rounded-2xl text-white/60 font-black tracking-widest hover:text-white transition-all active:scale-95"
            >
              VOLTAR PARA MINHAS APOSTAS
            </button>
          </>
        )}
      </div>
    );
  };

  const renderRules = () => (
    <div className="space-y-8">
      <h2 className="text-3xl font-black text-white tracking-tighter">Regras Oficiais</h2>
      
      <div className="space-y-4">
        {[
          { icon: <Target className="text-indigo-400" />, title: "O Jogo", desc: `Escolha 15 números entre 1 e 25 por bilhete (R$ ${formatBRL(VALOR_APOSTA)}).` },
          { icon: <Trophy className="text-emerald-400" />, title: "Premiação", desc: `Ganham todos que acertarem ${MIN_HITS_TO_WIN} ou mais números do sorteio.` },
          { icon: <ArrowUpCircle className="text-purple-400" />, title: "Acúmulo", desc: "Caso não haja ganhadores na rodada, 80% do prêmio acumula para o próximo sorteio." },
          { icon: <Wallet className="text-amber-400" />, title: "Divisão", desc: "20% do valor arrecadado é destinado à manutenção e operações do sistema." },
          { icon: <Clock className="text-blue-400" />, title: "Confirmação", desc: "Após o pagamento via PIX Mercado Pago, a aposta é liberada automaticamente." }
        ].map((rule, i) => (
          <div key={i} className="flex gap-6 p-6 bg-[#141418] rounded-[2rem] border border-white/5">
            <div className="w-12 h-12 bg-white/5 rounded-2xl flex items-center justify-center shrink-0">
              {rule.icon}
            </div>
            <div>
              <h4 className="text-white font-black mb-1">{rule.title}</h4>
              <p className="text-white/50 text-sm leading-relaxed">{rule.desc}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="p-8 bg-indigo-500/10 border border-indigo-500/20 rounded-[2.5rem] text-center">
        <p className="text-indigo-200 text-sm font-medium mb-6">Ficou com alguma dúvida?</p>
        <button 
          onClick={handleSupportClick}
          className="w-full h-14 bg-indigo-500 rounded-2xl text-white font-black tracking-wide shadow-lg shadow-indigo-500/20 active:scale-95 transition-all"
        >
          SUPORTE VIP NO WHATSAPP
        </button>
      </div>
    </div>
  );

  const renderAdmin = () => {
    if (profile?.role !== 'admin') return null;
    return <AdminPanel onClose={() => setView('home')} gameState={gameState} />;
  };

  return (
    <div className="flex-1 flex flex-col bg-[#0a0a0c] text-white overflow-hidden max-w-md mx-auto w-full relative">
      <header className="flex items-center justify-between p-6 pt-10 shrink-0">
        <button onClick={handleLogoClick} className="flex items-center gap-3 text-left">
          <div className="w-10 h-10 rounded-xl overflow-hidden glass-card flex items-center justify-center border border-white/10 shrink-0 bg-amber-500/10 shadow-[0_0_15px_rgba(251,191,36,0.1)]">
            <Clover size={22} className="text-[#FFD700] fill-[#FFD700]/10 drop-shadow-[0_0_8px_rgba(255,215,0,0.4)]" />
          </div>
          <div>
            <div className="text-[10px] text-white/40 font-black uppercase tracking-widest leading-none mb-1">Loteria VIP</div>
            <div className="text-sm font-bold text-white leading-none tracking-tighter">LOTO 12 VIP</div>
          </div>
        </button>
        <div className="flex items-center gap-2">
          {profile?.role === 'admin' && (
            <button 
              onClick={() => setView('admin')}
              className={cn(
                "p-2 rounded-xl transition-all active:scale-90 border",
                view === 'admin' ? "bg-indigo-500 text-white border-indigo-400" : "bg-white/5 text-indigo-400 border-white/10"
              )}
            >
              <ShieldCheck size={20} />
            </button>
          )}
          <button onClick={() => auth.signOut()} className="p-2 bg-white/5 border border-white/10 rounded-xl text-white/40 hover:text-red-400 hover:bg-red-400/10 transition-all active:scale-90">
            <LogOut size={20} />
          </button>
        </div>
      </header>

      <main ref={mainRef} className="flex-1 overflow-y-auto px-6 pb-24 no-scrollbar">
        <div key={view} className={view === 'bet' ? 'h-full' : 'min-h-full'}>
            {view === 'home' && renderHome()}
            {view === 'bet' && renderBet()}
            {view === 'history' && renderHistory()}
            {view === 'rules' && renderRules()}
            {view === 'checkout' && (
              <CheckoutErrorBoundary
                onBack={() => {
                  resetCheckoutState();
                  setView('history');
                }}
                onRetry={() => {
                  if (selectedBetForCheckout) {
                    resetCheckoutState();
                    initiatePayment(selectedBetForCheckout);
                  }
                }}
              >
                {renderCheckout()}
              </CheckoutErrorBoundary>
            )}
            {view === 'admin' && renderAdmin()}
        </div>
      </main>

      {/* Bottom Nav Sidebar for mobile to avoid covering buttons */}
      {view !== 'admin' && view !== 'bet' && view !== 'checkout' && (
        <nav className="fixed right-4 bottom-24 flex flex-col gap-4 z-40">
          <button 
            onClick={() => setView('bet')} 
            className="w-14 h-14 bg-emerald-500 rounded-2xl flex items-center justify-center text-white shadow-2xl shadow-emerald-500/40 border-2 border-[#0a0a0c] active:scale-90 transition-all group"
          >
            <PlusCircle size={28} />
            <div className="absolute right-16 bg-[#141418] px-3 py-1.5 rounded-lg border border-white/10 text-[10px] font-black text-white whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none uppercase tracking-widest">
              Jogar Agora
            </div>
          </button>
          <button 
            onClick={() => setView('history')} 
            className={cn(
              "w-14 h-14 rounded-2xl flex items-center justify-center shadow-2xl border-2 border-[#0a0a0c] active:scale-90 transition-all group",
              view === 'history' ? "bg-indigo-500 text-white" : "bg-[#141418] text-white/40 border-white/5"
            )}
          >
            <Ticket size={24} />
            <div className="absolute right-16 bg-[#141418] px-3 py-1.5 rounded-lg border border-white/10 text-[10px] font-black text-white whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none uppercase tracking-widest">
              Meus Jogos
            </div>
          </button>
          <button 
            onClick={() => setView('home')} 
            className={cn(
              "w-14 h-14 rounded-2xl flex items-center justify-center shadow-2xl border-2 border-[#0a0a0c] active:scale-90 transition-all group",
              view === 'home' ? "bg-indigo-500 text-white" : "bg-[#141418] text-white/40 border-white/5"
            )}
          >
            <Target size={24} />
            <div className="absolute right-16 bg-[#141418] px-3 py-1.5 rounded-lg border border-white/10 text-[10px] font-black text-white whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none uppercase tracking-widest">
              Dashboard
            </div>
          </button>
        </nav>
      )}
    </div>
  );
}

// Separate management components
const AdminPanel = ({ onClose, gameState }: { onClose: () => void; gameState: GameState | null }) => {
  const [bets, setBets] = useState<Bet[]>([]);
  const [activeTab, setActiveTab] = useState<'pending' | 'draw' | 'stats' | 'users'>('pending');
  const [resultInput, setResultInput] = useState<string>('');
  const [bonusInput, setBonusInput] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [usersList, setUsersList] = useState<UserProfile[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);
  const [confirmAdminUserId, setConfirmAdminUserId] = useState<string | null>(null);
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);
  const [adminActionFeedback, setAdminActionFeedback] = useState<{ userId: string; type: 'success' | 'error'; text: string } | null>(null);
  const [usersCpfMap, setUsersCpfMap] = useState<Record<string, string>>({});
  const [usersEmailMap, setUsersEmailMap] = useState<Record<string, string>>({});
  const [usersWhatsappMap, setUsersWhatsappMap] = useState<Record<string, string>>({});

  useEffect(() => {
    const q = query(collection(db, 'bets'), limit(500));
    const unsubBets = onSnapshot(
      q,
      (snap) => {
        setBets(
          snap.docs
            .map((d) => ({ id: d.id, ...d.data() } as Bet))
            .filter((b) => b.userId !== 'deleted')
        );
      },
      (err) => {
        console.error('Erro ao listar apostas (admin):', err);
      }
    );

    const usersQuery = query(collection(db, 'users'), limit(500));
    const usersUnsub = onSnapshot(
      usersQuery,
      (snap) => {
        const cpfMap: Record<string, string> = {};
        const emailMap: Record<string, string> = {};
        const whatsappMap: Record<string, string> = {};
        const list: UserProfile[] = [];
        snap.docs.forEach((d) => {
          const raw = d.data() as UserProfile;
          const uid = raw.userId || d.id;
          const data: UserProfile = { ...raw, userId: uid };
          list.push(data);
          if (uid) {
            if (data.cpf) cpfMap[uid] = data.cpf;
            if (data.email) emailMap[uid] = data.email;
            if (data.whatsapp) whatsappMap[uid] = data.whatsapp;
          }
        });
        setUsersList(list);
        setUsersCpfMap(cpfMap);
        setUsersEmailMap(emailMap);
        setUsersWhatsappMap(whatsappMap);
      },
      (err) => {
        console.error('Erro ao listar usuários (admin):', err);
      }
    );

    return () => {
      unsubBets();
      usersUnsub();
    };
  }, []);

  const handleApprove = async (id: string) => {
    if (!gameState) return;
    const bet = bets.find((b) => b.id === id);
    if (!bet || bet.status !== 'pending') return;

    setIsProcessing(true);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'bets', id), {
        status: 'active',
        paymentId: bet.paymentId || `manual_${Date.now()}`,
        paidAt: serverTimestamp(),
      });
      batch.set(
        doc(db, 'system', 'state'),
        {
          currentPool: increment(VALOR_APOSTA),
          lastActivatedBetId: id,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      await batch.commit();
    } catch (e) {
      console.error(e);
      alert('Erro ao aprovar aposta.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleReject = async (id: string) => {
    try {
      await updateDoc(doc(db, 'bets', id), { status: 'loser' });
    } catch (e) {
      console.error(e);
      alert('Erro ao recusar aposta.');
    }
  };

  const handleToggleAdmin = async (targetUser: UserProfile) => {
    if (!targetUser?.userId) return;
    if (targetUser.email?.toLowerCase() === ADMIN_EMAIL) {
      setAdminActionFeedback({
        userId: targetUser.userId,
        type: 'error',
        text: 'O administrador principal não pode ter a permissão removida.',
      });
      return;
    }
    if (targetUser.userId === auth.currentUser?.uid) {
      setAdminActionFeedback({
        userId: targetUser.userId,
        type: 'error',
        text: 'Você não pode alterar sua própria permissão.',
      });
      return;
    }

    const nextRole = targetUser.role === 'admin' ? 'user' : 'admin';
    setUpdatingUserId(targetUser.userId);
    setAdminActionFeedback(null);
    try {
      await updateDoc(doc(db, 'users', targetUser.userId), {
        role: nextRole,
        updatedAt: serverTimestamp(),
      });
      setConfirmAdminUserId(null);
      setAdminActionFeedback({
        userId: targetUser.userId,
        type: 'success',
        text:
          nextRole === 'admin'
            ? 'Usuário promovido a Administrador com sucesso!'
            : 'Permissão de administrador removida com sucesso!',
      });
    } catch (e: any) {
      console.error('Erro ao alterar permissão:', e);
      setAdminActionFeedback({
        userId: targetUser.userId,
        type: 'error',
        text: 'Erro ao alterar permissão: ' + (e?.message || 'verifique sua conexão/permissão.'),
      });
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleAddBonus = async () => {
    if (!gameState) {
      alert('Aguarde o carregamento dos dados...');
      return;
    }
    
    const cleanInput = bonusInput.replace(/\./g, '').replace(',', '.');
    const amount = parseFloat(cleanInput);
    
    if (isNaN(amount) || amount <= 0) {
      alert('Valor inválido. Use formato como 100 ou 100,00');
      return;
    }

    setIsProcessing(true);
    try {
      const stateRef = doc(db, 'system', 'state');
      
      // Garantir que o valor inicial seja numérico se estiver nulo/indefinido
      const currentAcc = gameState.accumulatedPrize || 0;
      
      await setDoc(stateRef, {
        accumulatedPrize: increment(amount),
        updatedAt: serverTimestamp()
      }, { merge: true });
      
      setBonusInput('');
      alert(`SUCESSO! Novo saldo bônus adicionado: R$ ${amount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}\nO prêmio total foi atualizado.`);
    } catch (e: any) {
      console.error("ERRO FIREBASE:", e);
      alert('ERRO AO ADICIONAR: ' + (e.message || 'Erro de permissão ou conexão.'));
    } finally {
      setIsProcessing(false);
    }
  };

  const processDraw = async () => {
    if (!gameState) {
      alert('Aguarde o carregamento do sistema...');
      return;
    }

    const nums = resultInput.trim().split(/[\s,]+/).map(n => parseInt(n)).filter(n => !isNaN(n) && n >= 1 && n <= 25);
    const sortedResult = Array.from(new Set(nums)).sort((a: number, b: number) => a - b);

    if (sortedResult.length !== 15) {
      alert(`Você inseriu ${sortedResult.length} números únicos válidos. São necessários exatamente 15.`);
      return;
    }

    if (!window.confirm('CONFIRMAR SORTEIO E FINALIZAR RODADA? Esta ação irá conferir todas as apostas e distribuir os prêmios conforme anunciado.')) return;

    setIsProcessing(true);
    console.log("INICIANDO FINALIZAÇÃO DE RODADA...");
    console.log("Resultado sorteado:", sortedResult);
    
    try {
      const currentRound = gameState.roundNumber || 1;
      console.log("Processando Rodada:", currentRound);

      // Considera apenas apostas pagas/ativas da rodada atual
      const activeBets = bets.filter(b => b.round === currentRound && b.status === 'active');
      
      console.log(`Encontradas ${activeBets.length} apostas para processar.`);

      const currentPoolSize = gameState.currentPool || 0;
      const houseFee = currentPoolSize * 0.2;
      const roundPrize = currentPoolSize - houseFee;
      
      // O prêmio TOTAL da rodada é o que foi arrecadado (menos 20%) + o que estava acumulado
      const baseAccumulated = gameState.accumulatedPrize || 0;
      const totalPrizePool = roundPrize + baseAccumulated;

      console.log("Prêmio Base Acumulado:", baseAccumulated);
      console.log("Arrecadação Líquida da Rodada:", roundPrize);
      console.log("Prêmio Total Disponível:", totalPrizePool);

      const winners: any[] = [];
      const drawResults: { id: string, hits: number, status: BetStatus }[] = [];

      activeBets.forEach(bet => {
        // Ignorar se não tiver números (segurança)
        if (!bet.numbers) return;
        
        const hits = bet.numbers.filter(n => sortedResult.includes(n)).length;
        const status = hits >= MIN_HITS_TO_WIN ? 'winner' : 'loser';
        
        drawResults.push({ id: bet.id!, hits, status });
        
        if (status === 'winner') {
          winners.push({ id: bet.id!, userId: bet.userId, hits });
        }
      });
      
      console.log(`Ganhadores: ${winners.length}`);

      // 1. Atualizar todas as apostas
      const BATCH_SIZE = 450; 
      for (let i = 0; i < drawResults.length; i += BATCH_SIZE) {
        const batch = writeBatch(db);
        const chunk = drawResults.slice(i, i + BATCH_SIZE);
        chunk.forEach(res => {
          batch.update(doc(db, 'bets', res.id), { status: res.status, hits: res.hits });
        });
        await batch.commit();
      }

      // 2. Definir novo estado
      const stateRef = doc(db, 'system', 'state');
      const totalWinners = winners.length;
      
      // Se houver ganhadores, o prêmio é dividido. Se não, TUDO acumula.
      let newAccumulated = 0;
      let prizePerWinner = 0;

      if (totalWinners > 0) {
        prizePerWinner = totalPrizePool / totalWinners;
        newAccumulated = 0; // Zerado pois foi distribuído
      } else {
        prizePerWinner = 0;
        newAccumulated = totalPrizePool; // Acumula o prêmio total para a próxima
      }

      await setDoc(stateRef, {
        lastDrawResult: sortedResult,
        accumulatedPrize: newAccumulated,
        currentPool: 0,
        roundNumber: currentRound + 1,
        lastPrizePerWinner: prizePerWinner,
        lastWinnersCount: totalWinners,
        lastTotalPrize: totalPrizePool,
        updatedAt: serverTimestamp(),
        lastUpdate: new Date().toISOString()
      }, { merge: true });

      setResultInput('');
      
      let message = totalWinners > 0 
        ? `RODADA FINALIZADA COM SUCESSO!\n\n${totalWinners} ganhador(es) encontrado(s).\nCada um receberá R$ ${prizePerWinner.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}.\n\nO prêmio para a próxima rodada começa zerado (R$ 0,00).`
        : `RODADA FINALIZADA!\n\nNinguém acertou ${MIN_HITS_TO_WIN}+ pontos.\nO prêmio de R$ ${totalPrizePool.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} foi ACUMULADO para a próxima rodada!`;

      alert(message);
    } catch (e: any) {
      console.error("Erro no sorteio:", e);
      alert('ERRO AO FINALIZAR RODADA: ' + (e.message || 'Verifique se você é o administrador autorizado.'));
    } finally {
      setIsProcessing(false);
    }
  };

  const handleClearBets = async () => {
    if (!window.confirm('Deseja APAGAR TODAS AS APOSTAS? Esta ação removerá permanentemente as apostas do banco de dados, mas NÃO resetará o prêmio acumulado nem a rodada atual.')) return;
    setIsProcessing(true);
    try {
      const allBetsIds = bets.map(b => b.id).filter((id): id is string => !!id);
      const BATCH_SIZE = 450;
      for (let i = 0; i < allBetsIds.length; i += BATCH_SIZE) {
        const batch = writeBatch(db);
        const chunk = allBetsIds.slice(i, i + BATCH_SIZE);
        chunk.forEach(id => batch.delete(doc(db, 'bets', id)));
        await batch.commit();
      }
      alert('TODAS AS APOSTAS FORAM APAGADAS!');
    } catch (e: any) {
      console.error("Erro no clear:", e);
      alert('ERRO: ' + (e.message || 'Erro de conexão/permissão.'));
    } finally {
      setIsProcessing(false);
    }
  };

  const handleReset = async () => {
    if (!window.confirm('ATENÇÃO: Deseja ZERAR TODO O SISTEMA? Isso apagará TODAS as apostas de todas as rodadas e resetará o acumulado para R$ 0,00.')) return;
    setIsProcessing(true);
    try {
      const allBetsIds = bets.map(b => b.id).filter((id): id is string => !!id);
      const BATCH_SIZE = 450;
      for (let i = 0; i < allBetsIds.length; i += BATCH_SIZE) {
        const batch = writeBatch(db);
        const chunk = allBetsIds.slice(i, i + BATCH_SIZE);
        chunk.forEach(id => batch.delete(doc(db, 'bets', id)));
        await batch.commit();
      }

      await setDoc(doc(db, 'system', 'state'), {
        currentPool: 0,
        accumulatedPrize: 0,
        roundNumber: 1,
        lastDrawResult: null,
        lastPrizePerWinner: 0,
        updatedAt: serverTimestamp()
      }, { merge: true });

      alert('SISTEMA RESETADO COM SUCESSO!');
    } catch (e: any) {
      console.error("Erro no reset:", e);
      alert('ERRO AO ZERAR SISTEMA: ' + (e.message || 'Verifique se você é o administrador autorizado.'));
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <motion.div 
      initial={{ y: '100%' }}
      animate={{ y: 0 }}
      exit={{ y: '100%' }}
      className="fixed inset-0 z-50 bg-[#0a0a0c] flex flex-col p-6"
    >
      <div className="flex items-center justify-between mb-8">
        <div>
          <h2 className="text-3xl font-black text-white tracking-tighter">Painel ADM</h2>
          <p className="text-white/40 text-[10px] font-black uppercase tracking-widest">Gestão do Bolão VIP</p>
        </div>
        <button onClick={onClose} className="p-3 bg-white/5 border border-white/10 rounded-2xl text-white/50">
          <XCircle size={24} />
        </button>
      </div>

      <div className="flex gap-1.5 mb-6 bg-[#141418] p-1.5 rounded-2xl border border-white/5">
        {[
          { id: 'pending', label: 'Pendentes', icon: <Clock size={13} /> },
          { id: 'draw', label: 'Sorteio', icon: <Target size={13} /> },
          { id: 'stats', label: 'Stats', icon: <History size={13} /> },
          { id: 'users', label: 'Usuários', icon: <UserIcon size={13} /> }
        ].map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id as 'pending' | 'draw' | 'stats' | 'users')}
            className={cn(
              "flex-1 h-11 rounded-xl text-[10px] font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all px-1",
              activeTab === tab.id ? "bg-indigo-500 text-white shadow-lg" : "text-white/40 hover:text-white"
            )}
          >
            {tab.icon} <span>{tab.label}</span>
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto no-scrollbar pb-10">
        {activeTab === 'pending' && (
          <div className="space-y-4">
            {bets.filter(b => b.status === 'pending').length === 0 ? (
              <div className="py-20 text-center opacity-30 italic text-sm">Nenhuma aposta pendente</div>
            ) : (
              bets.filter(b => b.status === 'pending').map(bet => (
                <div key={bet.id} className="bg-[#141418] border border-white/5 rounded-3xl p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-lg bg-indigo-500/10 flex items-center justify-center text-indigo-400 font-bold text-xs uppercase">
                        {bet.userName?.[0] || '?'}
                      </div>
                      <div>
                        <div className="text-sm font-bold text-white leading-none">{bet.userName}</div>
                        <div className="text-[9px] text-white/30 lowercase mt-0.5">{usersEmailMap[bet.userId] || 'sem e-mail'}</div>
                        <div className="text-[10px] text-white/40 uppercase font-black tracking-widest mt-1">
                          CPF: {usersCpfMap[bet.userId] || 'N/A'} • SÉRIE: {bet.serial}
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {bet.numbers.map(n => (
                      <span key={n} className="w-6 h-6 rounded-md bg-white/5 border border-white/10 flex items-center justify-center text-[10px] text-white/60">{n}</span>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <button 
                      onClick={() => handleApprove(bet.id!)}
                      className="flex-1 h-12 bg-emerald-500 rounded-xl text-white text-[10px] font-black uppercase tracking-widest"
                    >
                      APROVAR
                    </button>
                    <button 
                      onClick={() => handleReject(bet.id!)}
                      className="flex-1 h-12 bg-red-500/10 border border-red-500/20 text-red-500 rounded-xl text-[10px] font-black uppercase tracking-widest"
                    >
                      RECUSAR
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === 'draw' && (() => {
          const previewNums = resultInput.trim().split(/[\s,]+/).map(n => parseInt(n)).filter(n => !isNaN(n) && n >= 1 && n <= 25);
          const sortedPreview = Array.from(new Set(previewNums)).sort((a: number, b: number) => a - b);
          const activeBetsForRound = bets.filter(b => b.status === 'active' && b.round === gameState?.roundNumber);
          
          return (
            <div className="space-y-6">
              <div className="bg-[#141418] border border-white/5 rounded-[2.5rem] p-8 mb-6">
                <h4 className="text-white font-black mb-4">Saldo Bônus</h4>
                <p className="text-white/40 text-[10px] mb-4 uppercase tracking-widest">Aumente o prêmio acumulado desta rodada</p>
                <div className="flex gap-4">
                  <div className="relative flex-1">
                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-white/20 font-black text-xs">R$</span>
                    <input 
                      type="text" 
                      value={bonusInput}
                      onChange={(e) => setBonusInput(e.target.value)}
                      placeholder="0,00"
                      className="w-full h-14 bg-white/5 border border-white/10 rounded-2xl px-12 text-white font-bold outline-none focus:border-indigo-500 transition-all text-sm"
                    />
                  </div>
                  <button 
                    disabled={isProcessing}
                    onClick={handleAddBonus}
                    className="h-14 px-6 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-20 text-white font-black rounded-2xl flex items-center gap-2 transition-all text-[10px] uppercase tracking-widest whitespace-nowrap"
                  >
                    {isProcessing ? <Loader2 className="animate-spin" size={16} /> : <><PlusCircle size={16} /> Adicionar</>}
                  </button>
                </div>
              </div>

              <div className="bg-[#141418] border border-white/5 rounded-[2.5rem] p-8">
                <div className="flex items-center justify-between mb-6">
                  <h4 className="text-white font-black">Novo Sorteio</h4>
                  <div className="px-3 py-1 bg-indigo-500/10 border border-indigo-500/20 rounded-full text-[10px] font-black text-indigo-400 uppercase tracking-widest">
                    Rodada #{gameState?.roundNumber}
                  </div>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
                  <div className="bg-white/5 p-4 rounded-2xl border border-white/5">
                    <div className="text-[9px] text-white/40 font-black uppercase tracking-widest mb-1">Apostas Ativas</div>
                    <div className="text-xl font-black text-white">{activeBetsForRound.length}</div>
                  </div>
                  <div className="bg-white/5 p-4 rounded-2xl border border-white/5">
                    <div className="text-[9px] text-white/40 font-black uppercase tracking-widest mb-1">Arrecadação (100%)</div>
                    <div className="text-xl font-black text-white">R$ {(gameState?.currentPool || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</div>
                  </div>
                  <div className="bg-white/5 p-4 rounded-2xl border border-white/5">
                    <div className="text-[9px] text-white/40 font-black uppercase tracking-widest mb-1">Saldo Bônus</div>
                    <div className="text-xl font-black text-blue-400">R$ {(gameState?.accumulatedPrize || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</div>
                  </div>
                  <div className="bg-white/5 p-4 rounded-2xl border border-white/5">
                    <div className="text-[9px] text-white/40 font-black uppercase tracking-widest mb-1">Prêmio Estimado</div>
                    <div className="text-xl font-black text-emerald-400">R$ {(((gameState?.currentPool || 0) * 0.8) + (gameState?.accumulatedPrize || 0)).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</div>
                  </div>
                </div>

                <div className="flex items-center justify-between mb-4">
                  <p className="text-white/40 text-xs uppercase tracking-widest font-black">Conferência de Resultado</p>
                  <div className={cn(
                    "px-3 py-1 rounded text-[10px] font-black",
                    sortedPreview.length === 15 ? "bg-emerald-500/20 text-emerald-400" : "bg-white/5 text-white/30"
                  )}>
                    {sortedPreview.length}/15 NÚMEROS
                  </div>
                </div>
                
                <textarea 
                  value={resultInput}
                  onChange={(e) => setResultInput(e.target.value)}
                  placeholder="Cole aqui os 15 números sorteados..."
                  className={cn(
                    "w-full h-32 bg-white/5 border rounded-2xl p-4 text-sm font-mono text-white outline-none transition-all mb-6",
                    sortedPreview.length === 15 ? "border-emerald-500/50" : "border-white/10 focus:border-indigo-500/50"
                  )}
                />

                {sortedPreview.length > 0 && (
                  <div className="mb-6 p-4 bg-indigo-500/5 border border-indigo-500/10 rounded-2xl">
                    <div className="text-[10px] font-black text-indigo-400 uppercase tracking-widest mb-2">Números Identificados ({sortedPreview.length})</div>
                    <div className="flex flex-wrap gap-1">
                      {sortedPreview.map(n => (
                        <span key={n} className="w-8 h-8 rounded-lg bg-indigo-500 text-white flex items-center justify-center text-xs font-bold shadow-lg shadow-indigo-500/20">{n}</span>
                      ))}
                    </div>
                  </div>
                )}

                {sortedPreview.length === 15 && (
                  <div className="mb-6 space-y-3">
                    <div className="text-[10px] font-black text-emerald-400 uppercase tracking-widest px-2">Conferência em Tempo Real</div>
                    <div className="bg-black/20 rounded-2xl overflow-hidden border border-white/5">
                      {activeBetsForRound.length === 0 ? (
                        <div className="p-4 text-white/30 text-xs italic text-center">Nenhuma aposta ativa para conferir</div>
                      ) : (
                        <div className="divide-y divide-white/5 max-h-60 overflow-y-auto">
                          {(() => {
                            const totalPool = (gameState?.currentPool || 0) * 0.8 + (gameState?.accumulatedPrize || 0);
                            const previewWinners = activeBetsForRound.filter(b => b.numbers.filter(n => sortedPreview.includes(n)).length >= MIN_HITS_TO_WIN);
                            const prizePerHead = previewWinners.length > 0 ? totalPool / previewWinners.length : totalPool;
                            
                            return activeBetsForRound.map(bet => {
                              const hits = bet.numbers.filter(n => sortedPreview.includes(n)).length;
                              const isWinner = hits >= MIN_HITS_TO_WIN;
                              return (
                                <div key={bet.id} className="p-4 flex items-center justify-between border-l-4 border-transparent hover:border-indigo-500 transition-all bg-white/5 mb-1 rounded-r-xl">
                                  <div>
                                    <div className="text-white font-bold text-xs flex items-center gap-2">
                                      {bet.userName}
                                      <span className="text-[9px] font-normal text-white/30 lowercase italic">
                                        {usersEmailMap[bet.userId] || 'sem e-mail'} • {usersWhatsappMap[bet.userId] || 'sem whats'}
                                      </span>
                                    </div>
                                    <div className="text-[10px] text-indigo-400/60 font-black tracking-widest mt-0.5 uppercase">
                                      SÉRIE: {bet.serial} 
                                      {isWinner && (
                                        <span className="ml-2 text-emerald-400">
                                          • GANHOU: R$ {prizePerHead.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  <div className={cn(
                                    "px-3 py-1 rounded-lg text-xs font-black shrink-0 ml-4 transition-all duration-500",
                                    isWinner ? "bg-emerald-500 text-white animate-pulse scale-105 shadow-lg shadow-emerald-500/20" : "bg-white/5 text-white/40"
                                  )}>
                                    {hits} ACERTOS
                                  </div>
                                </div>
                              );
                            });
                          })()}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <button 
                  disabled={isProcessing || sortedPreview.length !== 15}
                  onClick={processDraw}
                  className="w-full h-16 bg-indigo-500 disabled:opacity-30 text-white font-black rounded-2xl shadow-xl shadow-indigo-500/20 active:scale-95 transition-all flex items-center justify-center gap-3"
                >
                  {isProcessing ? <Loader2 className="animate-spin" /> : <><Target /> CONFIRMAR E FINALIZAR RODADA</>}
                </button>
              </div>

              <div className="p-4 grid grid-cols-2 gap-4">
                <button 
                  disabled={isProcessing}
                  onClick={handleClearBets}
                  className="flex items-center justify-center gap-2 text-white/40 hover:text-white border border-white/5 hover:bg-white/5 font-bold text-[10px] uppercase tracking-widest p-4 rounded-2xl transition-all"
                >
                  {isProcessing ? <Loader2 className="animate-spin" size={14} /> : <><Trash size={14} /> Apagar Apostas</>}
                </button>
                <button 
                  disabled={isProcessing}
                  onClick={handleReset}
                  className="flex items-center justify-center gap-2 text-red-500/50 hover:text-red-500 border border-red-500/10 hover:bg-red-500/5 font-bold text-[10px] uppercase tracking-widest p-4 rounded-2xl transition-all"
                >
                  {isProcessing ? <Loader2 className="animate-spin" size={14} /> : <><Trash2 size={14} /> Zerar Sistema</>}
                </button>
              </div>
            </div>
          )
        })()}

        {activeTab === 'stats' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="bg-[#141418] p-6 rounded-3xl border border-white/5 text-center">
                <div className="text-[10px] text-white/40 font-black uppercase tracking-widest mb-1">Apostas Ativas</div>
                <div className="text-3xl font-black text-white">{bets.filter(b => b.status === 'active' && b.round === gameState?.roundNumber).length}</div>
              </div>
              <div className="bg-[#141418] p-6 rounded-3xl border border-white/5 text-center">
                <div className="text-[10px] text-white/40 font-black uppercase tracking-widest mb-1">Usuários</div>
                <div className="text-3xl font-black text-white">{(new Set(bets.map(b => b.userId))).size}</div>
              </div>
            </div>
            
            <div className="bg-[#141418] p-8 rounded-[2.5rem] border border-white/5">
              <h4 className="text-white font-black mb-6">Arrecadação Total</h4>
              <div className="space-y-4">
                <div className="flex justify-between items-center text-sm">
                  <span className="text-white/40">Total em Jogo</span>
                  <span className="font-bold">R$ {((gameState?.currentPool || 0) + (gameState?.accumulatedPrize || 0)).toFixed(2)}</span>
                </div>
                <div className="flex justify-between items-center text-sm">
                  <span className="text-white/40">Comissão Sistema (20%)</span>
                  <span className="font-bold text-amber-500">R$ {((gameState?.currentPool || 0) * 0.2).toFixed(2)}</span>
                </div>
                <div className="h-px bg-white/5" />
                <div className="flex justify-between items-center">
                  <span className="text-white/60 font-medium">Líquido Premiável</span>
                  <span className="text-xl font-black text-emerald-400">R$ {(((gameState?.currentPool || 0) * 0.8) + (gameState?.accumulatedPrize || 0)).toFixed(2)}</span>
                </div>
              </div>
            </div>

            <div className="bg-[#141418] p-8 rounded-[2.5rem] border border-white/5">
              <h4 className="text-white font-black mb-6">Lista de Participantes ({bets.filter(b => b.status === 'active' && b.round === gameState?.roundNumber).length})</h4>
              <div className="space-y-3 max-h-96 overflow-y-auto no-scrollbar">
                {bets.filter(b => b.status === 'active' && b.round === gameState?.roundNumber).map(bet => (
                  <div key={bet.id} className="p-4 bg-white/5 rounded-2xl border border-white/5">
                    <div className="flex items-center justify-between mb-2">
                       <div className="text-xs font-bold text-white">{bet.userName}</div>
                       <div className="text-[10px] text-indigo-400 font-bold tracking-widest leading-none">SÉRIE: {bet.serial}</div>
                    </div>
                    <div className="text-[9px] text-white/30 lowercase mb-2">
                      {usersEmailMap[bet.userId] || 'sem e-mail'} • {usersWhatsappMap[bet.userId] || 'sem whats'} • {usersCpfMap[bet.userId] || 'sem CPF'}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {bet.numbers.map(n => (
                        <span key={n} className="w-5 h-5 rounded bg-white/10 text-white flex items-center justify-center text-[8px] font-bold">{n}</span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'users' && (() => {
          const term = userSearch.trim().toLowerCase();
          const digitsTerm = term.replace(/\D/g, '');
          const filteredUsers = usersList
            .filter((u) => {
              if (!term) return true;
              const nameMatch = (u.name || '').toLowerCase().includes(term);
              const emailMatch = (u.email || '').toLowerCase().includes(term);
              const cpfDigits = (u.cpf || '').replace(/\D/g, '');
              const whatsDigits = (u.whatsapp || '').replace(/\D/g, '');
              const cpfMatch = digitsTerm ? cpfDigits.includes(digitsTerm) : false;
              const whatsMatch = digitsTerm ? whatsDigits.includes(digitsTerm) : false;
              return nameMatch || emailMatch || cpfMatch || whatsMatch;
            })
            .sort((a, b) => (a.name || '').localeCompare(b.name || ''));

          return (
            <div className="space-y-4">
              <div className="bg-[#141418] border border-white/5 rounded-3xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-white font-black text-sm">Usuários Cadastrados ({filteredUsers.length})</h4>
                </div>
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Buscar por nome, CPF, WhatsApp ou e-mail..."
                  className="w-full h-12 bg-white/5 border border-white/10 rounded-2xl px-4 text-white text-xs outline-none focus:border-indigo-500/50"
                />
                <div className="bg-indigo-500/10 border border-indigo-500/20 rounded-2xl p-3 flex gap-2.5">
                  <Info size={16} className="text-indigo-400 shrink-0 mt-0.5" />
                  <p className="text-[11px] text-indigo-200/75 leading-relaxed">
                    Por segurança, senhas são criptografadas pelo sistema de autenticação e não ficam salvas nem visíveis. Se um usuário esquecer a senha, exclua a conta no Firebase Authentication para ele recadastrar.
                  </p>
                </div>
              </div>

              {filteredUsers.length === 0 ? (
                <div className="py-16 text-center opacity-40 italic text-sm">
                  Nenhum usuário encontrado.
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredUsers.map((u) => {
                    const userBets = bets
                      .filter((b) => b.userId === u.userId)
                      .sort((a, b) => {
                        const timeA = a.createdAt?.toMillis ? a.createdAt.toMillis() : (a.createdAt?.seconds ? a.createdAt.seconds * 1000 : Number(a.createdAt || 0));
                        const timeB = b.createdAt?.toMillis ? b.createdAt.toMillis() : (b.createdAt?.seconds ? b.createdAt.seconds * 1000 : Number(b.createdAt || 0));
                        return timeB - timeA;
                      });
                    const activeCount = userBets.filter((b) => b.status === 'active').length;
                    const pendingCount = userBets.filter((b) => b.status === 'pending').length;
                    const cleanWhats = (u.whatsapp || '').replace(/\D/g, '');
                    const isExpanded = expandedUserId === u.userId;

                    return (
                      <div
                        key={u.userId}
                        className={cn(
                          "bg-[#141418] border rounded-3xl overflow-hidden transition-all",
                          isExpanded ? "border-indigo-500/40" : "border-white/5"
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => setExpandedUserId(isExpanded ? null : u.userId)}
                          className="w-full p-5 space-y-3 text-left active:bg-white/[0.02] transition-colors"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-10 h-10 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-400 font-black text-sm uppercase shrink-0">
                                {u.name?.[0] || '?'}
                              </div>
                              <div className="min-w-0">
                                <div className="text-white font-bold text-sm truncate">{u.name || 'Sem nome'}</div>
                                <div className="text-[10px] text-white/40 truncate">{u.email || 'Sem e-mail'}</div>
                              </div>
                            </div>
                            <span className={cn(
                              "text-[9px] font-black uppercase px-2.5 py-1 rounded-lg shrink-0",
                              u.role === 'admin' ? "bg-amber-500/15 text-amber-400" : "bg-white/5 text-white/50"
                            )}>
                              {u.role === 'admin' ? 'Admin' : 'Usuário'}
                            </span>
                          </div>

                          <div className="grid grid-cols-2 gap-2 text-xs">
                            <div className="bg-white/5 rounded-xl px-3 py-2">
                              <div className="text-[9px] text-white/40 font-black uppercase tracking-wider">CPF</div>
                              <div className="text-white/90 font-mono text-[11px]">{u.cpf || 'Não informado'}</div>
                            </div>
                            <div className="bg-white/5 rounded-xl px-3 py-2">
                              <div className="text-[9px] text-white/40 font-black uppercase tracking-wider">WhatsApp</div>
                              <div className="text-white/90 font-mono text-[11px]">{u.whatsapp || 'Não informado'}</div>
                            </div>
                          </div>

                          <div className="flex items-center justify-between pt-1 gap-2">
                            <div className="flex items-center gap-2 text-[10px] font-bold flex-wrap">
                              <span className="text-emerald-400">{activeCount} paga(s)</span>
                              <span className="text-white/20">•</span>
                              <span className="text-amber-400">{pendingCount} pendente(s)</span>
                              <span className="text-indigo-300/70 ml-1">
                                {isExpanded ? '▲ Ocultar apostas' : '▼ Ver apostas'}
                              </span>
                            </div>
                            {cleanWhats.length >= 10 && (
                              <a
                                href={`https://wa.me/${cleanWhats.startsWith('55') ? cleanWhats : `55${cleanWhats}`}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="text-[10px] font-black uppercase tracking-wider bg-emerald-500/15 text-emerald-400 px-3 py-1.5 rounded-xl border border-emerald-500/20 shrink-0"
                              >
                                WhatsApp
                              </a>
                            )}
                          </div>
                        </button>

                        {isExpanded && (
                          <div className="border-t border-white/5 bg-black/20 p-4 space-y-3">
                            {u.email?.toLowerCase() !== ADMIN_EMAIL && u.userId !== auth.currentUser?.uid && (
                              <div className="space-y-2">
                                {confirmAdminUserId === u.userId ? (
                                  <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-3 space-y-2.5">
                                    <p className="text-[11px] text-amber-200 font-bold text-center">
                                      {u.role === 'admin'
                                        ? 'Remover permissão de administrador deste usuário?'
                                        : 'Conceder acesso TOTAL de administrador para este usuário?'}
                                    </p>
                                    <div className="flex gap-2">
                                      <button
                                        type="button"
                                        disabled={updatingUserId === u.userId}
                                        onClick={() => handleToggleAdmin(u)}
                                        className={cn(
                                          "flex-1 h-10 rounded-xl text-[10px] font-black uppercase tracking-widest flex items-center justify-center gap-1.5 transition-all active:scale-95 disabled:opacity-50",
                                          u.role === 'admin'
                                            ? "bg-red-500 text-white"
                                            : "bg-amber-500 text-black"
                                        )}
                                      >
                                        {updatingUserId === u.userId ? (
                                          <Loader2 className="animate-spin" size={14} />
                                        ) : (
                                          <span>CONFIRMAR</span>
                                        )}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={updatingUserId === u.userId}
                                        onClick={() => setConfirmAdminUserId(null)}
                                        className="flex-1 h-10 rounded-xl border border-white/10 text-white/70 text-[10px] font-black uppercase tracking-widest active:scale-95 transition-all"
                                      >
                                        <span>CANCELAR</span>
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={updatingUserId === u.userId}
                                    onClick={() => {
                                      setAdminActionFeedback(null);
                                      setConfirmAdminUserId(u.userId);
                                    }}
                                    className={cn(
                                      "w-full h-11 rounded-2xl text-[10px] font-black uppercase tracking-widest flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-40 border cursor-pointer",
                                      u.role === 'admin'
                                        ? "bg-red-500/10 border-red-500/20 text-red-400"
                                        : "bg-amber-500/15 border-amber-500/30 text-amber-300"
                                    )}
                                  >
                                    <ShieldCheck size={15} />
                                    <span>{u.role === 'admin' ? 'REMOVER PERMISSÃO DE ADMIN' : 'TORNAR ADMINISTRADOR'}</span>
                                  </button>
                                )}

                                {adminActionFeedback?.userId === u.userId && (
                                  <div className={cn(
                                    "rounded-xl px-3 py-2 text-[11px] font-bold text-center border",
                                    adminActionFeedback.type === 'success'
                                      ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                                      : "bg-red-500/10 border-red-500/30 text-red-300"
                                  )}>
                                    {adminActionFeedback.text}
                                  </div>
                                )}
                              </div>
                            )}

                            <div className="text-[10px] font-black uppercase tracking-widest text-white/40 px-1">
                              Apostas de {u.name || 'Usuário'} ({userBets.length})
                            </div>

                            {userBets.length === 0 ? (
                              <div className="py-6 text-center text-white/30 text-xs italic">
                                Este usuário ainda não possui apostas registradas.
                              </div>
                            ) : (
                              userBets.map((bet) => (
                                <div
                                  key={bet.id}
                                  className={cn(
                                    "rounded-2xl p-4 border space-y-3",
                                    bet.status === 'pending'
                                      ? "bg-amber-500/5 border-amber-500/30"
                                      : bet.status === 'active'
                                        ? "bg-white/5 border-indigo-500/20"
                                        : bet.status === 'winner'
                                          ? "bg-emerald-500/5 border-emerald-500/30"
                                          : "bg-white/[0.03] border-white/5"
                                  )}
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <div>
                                      <div className="text-[10px] font-black text-indigo-400 tracking-widest">
                                        SÉRIE: {bet.serial}
                                      </div>
                                      <div className="text-[10px] text-white/40 mt-0.5">
                                        Rodada #{bet.round} • Ticket #{bet.id?.slice(-6).toUpperCase()}
                                      </div>
                                      {bet.paymentId && (
                                        <div className="text-[9px] text-white/30 font-mono mt-0.5">
                                          PIX ID: {bet.paymentId}
                                        </div>
                                      )}
                                    </div>
                                    <span className={cn(
                                      "text-[9px] font-black uppercase px-2.5 py-1 rounded-lg shrink-0",
                                      bet.status === 'pending' ? "bg-amber-500/15 text-amber-400" :
                                      bet.status === 'active' ? "bg-emerald-500/15 text-emerald-400" :
                                      bet.status === 'winner' ? "bg-emerald-500/25 text-emerald-300" :
                                      "bg-red-500/15 text-red-400"
                                    )}>
                                      {bet.status === 'pending' ? 'Pendente' :
                                       bet.status === 'active' ? 'Paga / Ativa' :
                                       bet.status === 'winner' ? 'Ganhadora' : 'Encerrada'}
                                    </span>
                                  </div>

                                  <div className="flex flex-wrap gap-1">
                                    {bet.numbers.map((n) => (
                                      <span
                                        key={n}
                                        className="w-6 h-6 rounded-md bg-white/10 text-white flex items-center justify-center text-[10px] font-bold"
                                      >
                                        {n}
                                      </span>
                                    ))}
                                  </div>

                                  {bet.hits !== undefined && (
                                    <div className="text-[10px] text-white/50 font-bold">
                                      Acertos: <span className="text-indigo-400">{bet.hits}</span>
                                    </div>
                                  )}

                                  {bet.status === 'pending' && bet.id && (
                                    <div className="flex gap-2 pt-1">
                                      <button
                                        type="button"
                                        disabled={isProcessing}
                                        onClick={() => handleApprove(bet.id!)}
                                        className="flex-1 h-10 bg-emerald-500 disabled:opacity-40 rounded-xl text-white text-[10px] font-black uppercase tracking-widest active:scale-95 transition-all"
                                      >
                                        {isProcessing ? 'LIBERANDO...' : 'LIBERAR APOSTA'}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isProcessing}
                                        onClick={() => handleReject(bet.id!)}
                                        className="flex-1 h-10 bg-red-500/10 border border-red-500/20 disabled:opacity-40 text-red-400 rounded-xl text-[10px] font-black uppercase tracking-widest active:scale-95 transition-all"
                                      >
                                        RECUSAR
                                      </button>
                                    </div>
                                  )}
                                </div>
                              ))
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })()}
      </div>
    </motion.div>
  );
};
