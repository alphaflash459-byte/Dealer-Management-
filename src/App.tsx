import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { User, Transaction, Product, StockOrder } from './types';
import Login from './components/Login';
import AdminDashboard from './components/AdminDashboard';
import UserDashboard from './components/UserDashboard';
import { onSnapshot, setDoc, doc } from 'firebase/firestore';
import { usersCollection, transactionsCollection, productsCollection, stockOrdersCollection, db } from './lib/firebase';


function useSpatialNavigation() {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName !== 'INPUT' && target.tagName !== 'SELECT') return;
      
      const input = target as HTMLInputElement;

      // Prevent default ArrowUp/ArrowDown on number inputs to avoid changing the value
      if (input.type === 'number' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
      }

      // We handle ArrowLeft and ArrowRight as well.
      // Many users want Left/Right to jump between columns in a grid when typing numbers.
      // If the input is type="number", we can't get cursor position, so let's just allow jumping 
      // with Left/Right. If they want to move cursor, they can use mouse.
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        if (input.type === 'number' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
            e.preventDefault();
        } else if (input.type !== 'number' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && input.tagName === 'INPUT') {
            // For text inputs, let them move the cursor
            return;
        }

        const inputs = Array.from(
          document.querySelectorAll('input:not([disabled]):not([readonly]):not([type="hidden"]), select:not([disabled])')
        ).filter(el => {
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        });

        const currentIndex = inputs.indexOf(input);
        if (currentIndex === -1) return;

        let nextInput: HTMLInputElement | HTMLSelectElement | null = null;
        const currentRect = input.getBoundingClientRect();

        if (e.key === 'ArrowDown') {
          let bestCandidate = null;
          let minScore = Infinity;
          for (let i = currentIndex + 1; i < inputs.length; i++) {
            const rect = inputs[i].getBoundingClientRect();
            if (rect.top >= currentRect.bottom - 8) {
              const overlapX = Math.min(currentRect.right, rect.right) - Math.max(currentRect.left, rect.left);
              const dx = Math.abs(rect.left - currentRect.left);
              
              if (overlapX > 0 || dx < 50) {
                 const dy = rect.top - currentRect.bottom;
                 // Score heavily weights Y distance, but uses X distance as a tie-breaker
                 const score = dy * 1000 + dx;
                 if (score < minScore) {
                     minScore = score;
                     bestCandidate = inputs[i];
                 }
              }
            }
          }
          nextInput = bestCandidate as HTMLInputElement | HTMLSelectElement | null;
        } else if (e.key === 'ArrowUp') {
          let bestCandidate = null;
          let minScore = Infinity;
          for (let i = currentIndex - 1; i >= 0; i--) {
            const rect = inputs[i].getBoundingClientRect();
            if (rect.bottom <= currentRect.top + 8) {
              const overlapX = Math.min(currentRect.right, rect.right) - Math.max(currentRect.left, rect.left);
              const dx = Math.abs(rect.left - currentRect.left);
              
              if (overlapX > 0 || dx < 50) {
                 const dy = currentRect.top - rect.bottom;
                 const score = dy * 1000 + dx;
                 if (score < minScore) {
                     minScore = score;
                     bestCandidate = inputs[i];
                 }
              }
            }
          }
          nextInput = bestCandidate as HTMLInputElement | HTMLSelectElement | null;
        } else if (e.key === 'ArrowRight') {
           nextInput = inputs[currentIndex + 1] as HTMLInputElement | HTMLSelectElement;
        } else if (e.key === 'ArrowLeft') {
           nextInput = inputs[currentIndex - 1] as HTMLInputElement | HTMLSelectElement;
        }

        if (nextInput) {
          nextInput.focus();
          if (nextInput.tagName === 'INPUT') {
            (nextInput as HTMLInputElement).select();
          }
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);
}

export default function App() {
  useSpatialNavigation();
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [stockOrders, setStockOrders] = useState<StockOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeAdminView, setActiveAdminView] = useState<'users' | 'products' | 'transactions' | 'stockOrders' | 'stockOut' | 'stockSold' | 'stockReturn' | 'warehouse' | 'dashboard'>('stockOut');
  const [activeUserView, setActiveUserView] = useState<'Stock Sold' | 'Stock Out' | 'Stock Return' | 'Stock Lost/Excess' | 'Report' | 'Stock Order'>('Stock Out');
  const [isHeaderVisible, setIsHeaderVisible] = useState(true);
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [isAIScannerModalOpen, setIsAIScannerModalOpen] = useState(false);
  const [isNavHidden, setIsNavHidden] = useState(false);
  const [impersonatedUser, setImpersonatedUser] = useState<User | null>(null);
  const [isSwitchUserModalOpen, setIsSwitchUserModalOpen] = useState(false);
  const [switchUserSearch, setSwitchUserSearch] = useState('');
  const lastScrollY = useRef(0);

  // Initial load
  useEffect(() => {
    // Check if there are any users, if not create default Admin
    const unsubscribeUsers = onSnapshot(usersCollection, (snapshot) => {
      const usersData = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as User));
      
      const hasAdmin = usersData.some(u => u.username === 'Admin');
      const hasServer = usersData.some(u => u.username === 'Server');
      
      if (!hasAdmin && usersData.length === 0) {
        // Create default Admin
        const defaultAdmin: User = {
          id: 'admin-1',
          username: 'Admin',
          password: '12345678',
          role: 'Admin',
          createdAt: new Date().toISOString()
        };
        setDoc(doc(db, 'users', defaultAdmin.id), defaultAdmin);
      }

      if (!hasServer) {
        // Create default Server
        const defaultServer: User = {
          id: 'server-1',
          username: 'Server',
          password: '12345678',
          role: 'Server',
          createdAt: new Date().toISOString()
        };
        setDoc(doc(db, 'users', defaultServer.id), defaultServer);
      }

      if (usersData.length > 0) {
        setUsers(usersData);
      }
      setLoading(false);
    });

    const unsubscribeTransactions = onSnapshot(transactionsCollection, (snapshot) => {
      const txData = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Transaction));
      setTransactions(txData);
    });

    const unsubscribeProducts = onSnapshot(productsCollection, (snapshot) => {
      const prodData = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Product));
      setProducts(prodData);
    });

    const unsubscribeStockOrders = onSnapshot(stockOrdersCollection, (snapshot) => {
      const ordersData = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as StockOrder));
      setStockOrders(ordersData);
    });

    return () => {
      unsubscribeUsers();
      unsubscribeTransactions();
      unsubscribeProducts();
      unsubscribeStockOrders();
    };
  }, []);

  const isActualAdmin = currentUser?.role === 'Admin' || currentUser?.role === 'Server';
  const effectiveUser = impersonatedUser && isActualAdmin
    ? (users.find(u => u.id === impersonatedUser.id) || impersonatedUser)
    : currentUser;
  const isViewingAsUser = Boolean(impersonatedUser && isActualAdmin);

  const ttyUser = users.find(u => u.username.toUpperCase() === 'TTY');
  const managedSubUsers = !currentUser
    ? []
    : currentUser.role === 'Server'
      ? users.filter(u => u.id !== currentUser.id)
      : users.filter(u =>
          u.role === 'User' && (
            u.createdBy === currentUser.id ||
            (!u.createdBy && ttyUser && currentUser.id === ttyUser.id)
          )
        );

  const filteredSwitchUsers = managedSubUsers.filter(u => {
    const q = switchUserSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      u.username.toLowerCase().includes(q) ||
      (u.phone && u.phone.toLowerCase().includes(q)) ||
      (u.carPlate && u.carPlate.toLowerCase().includes(q)) ||
      (u.salesArea && u.salesArea.toLowerCase().includes(q))
    );
  });

  const handleSwitchToUser = (targetUser: User) => {
    if (!isActualAdmin || targetUser.id === currentUser?.id) return;
    setImpersonatedUser(targetUser);
    if (targetUser.role === 'Admin') {
      setActiveAdminView('stockOut');
    } else {
      setActiveUserView('Stock Out');
    }
    setIsSwitchUserModalOpen(false);
    setIsUserMenuOpen(false);
    setSwitchUserSearch('');
  };

  const handleReturnToAdmin = () => {
    setImpersonatedUser(null);
    setIsSwitchUserModalOpen(false);
    setIsUserMenuOpen(false);
    setSwitchUserSearch('');
  };

  const handleLogout = () => {
    setImpersonatedUser(null);
    setIsSwitchUserModalOpen(false);
    setIsUserMenuOpen(false);
    setCurrentUser(null);
  };

  // Filter products based on effectiveUser's Admin parent
  const getManagedProducts = () => {
    if (!effectiveUser) return [];
    if (effectiveUser.role === 'Server') {
      return products; // Server sees all products
    }
    const adminId = effectiveUser.role === 'Admin' ? effectiveUser.id : (effectiveUser.createdBy || 'admin-1');
    return products.filter(p => p.createdBy === adminId || (!p.createdBy && adminId === 'admin-1'));
  };

  const handleDoubleClick = (e: React.MouseEvent) => {
    // Only toggle on PC/Tablet sizes (md and up)
    if (window.innerWidth < 768) return;
    
    const target = e.target as HTMLElement;
    // Don't toggle if clicking on interactive elements
    if (['INPUT', 'BUTTON', 'TEXTAREA', 'SELECT', 'A', 'LABEL', 'OPTION'].includes(target.tagName) || target.closest('button, a, input, select, textarea')) {
      return;
    }
    setIsNavHidden(!isNavHidden);
  };

  // Reset mobile header visibility when switching tabs
  useEffect(() => {
    setIsHeaderVisible(true);
  }, [activeAdminView, activeUserView]);

  if (loading) {
    return (
      <div className="min-h-[100dvh] bg-slate-50 flex justify-center items-center">
        <div className="text-slate-500 font-bold">កំពុងផ្ទុកទិន្នន័យ...</div>
      </div>
    );
  }

  if (!currentUser || !effectiveUser) {
    return <Login users={users} onLogin={setCurrentUser} />;
  }

  return (
    <div className="flex flex-col md:flex-row w-full h-[100dvh] overflow-x-hidden font-sans bg-slate-50" onDoubleClick={handleDoubleClick}>
      {/* NAVIGATION (Sidebar on Tablet/PC, Bottom Bar on Mobile) */}
      <nav className={`md:relative w-full ${isNavHidden ? 'md:hidden' : 'md:w-64'} bg-white/80 md:bg-white backdrop-blur-xl md:backdrop-blur-none border-t md:border-t-0 md:border-r border-slate-200/50 z-50 shrink-0 order-2 md:order-1 transition-all shadow-[0_-10px_30px_-10px_rgba(0,0,0,0.1)] md:shadow-none pb-safe rounded-t-3xl md:rounded-none`}>
        <div className="hidden md:flex items-center space-x-3 p-6 mb-2 border-b border-slate-50">
            <div className="bg-emerald-600 text-white p-2.5 rounded-xl shadow-md shadow-emerald-600/30">
                <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" /></svg>
            </div>
            <h1 className="text-base font-black text-slate-800 tracking-wide leading-tight">គ្រប់គ្រង<br/><span className="text-emerald-600">ស្តុកទំនិញ</span></h1>
        </div>

        <div className="flex md:flex-col overflow-x-auto md:overflow-x-visible justify-between md:justify-start flex-nowrap w-full h-[75px] md:h-auto pb-safe-bottom pt-2 md:pt-4 px-3 md:px-4 md:space-y-2 custom-scroll space-x-2 md:space-x-0 shrink-0 border-t md:border-t-0 border-slate-100">
            {effectiveUser.role === 'Admin' || effectiveUser.role === 'Server' ? (
              <>
                <button onClick={() => setActiveAdminView('stockOut')} className={`group flex flex-col md:flex-row items-center justify-center md:justify-start w-16 md:w-full h-full md:h-auto md:p-3 md:rounded-2xl transition-all shrink-0 ${activeAdminView === 'stockOut' ? 'text-emerald-600 md:bg-emerald-50' : 'text-slate-400 hover:bg-slate-50'}`}>
                    <div className={`nav-icon p-1.5 md:p-2 rounded-2xl transition transform mb-1 md:mb-0 md:mr-4 shrink-0 ${activeAdminView === 'stockOut' ? 'bg-emerald-100 text-emerald-700 scale-110 md:scale-100' : 'md:scale-100 md:group-hover:scale-110'}`}>
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6 md:h-5 md:w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14 16H5a2 2 0 01-2-2V6a2 2 0 012-2h9M14 16h4.5a1.5 1.5 0 001.5-1.5v-3.5L17 7h-3M5.5 18.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5zm13 0a2.5 2.5 0 100-5 2.5 2.5 0 000 5z" />
                        </svg>
                    </div>
                    <span className="text-[10px] md:text-sm font-bold whitespace-nowrap">ស្តុកឡើងឡាន</span>
                </button>
                <button onClick={() => setActiveAdminView('stockSold')} className={`group flex flex-col md:flex-row items-center justify-center md:justify-start w-16 md:w-full h-full md:h-auto md:p-3 md:rounded-2xl transition-all shrink-0 ${activeAdminView === 'stockSold' ? 'text-emerald-600 md:bg-emerald-50' : 'text-slate-400 hover:bg-slate-50'}`}>
                    <div className={`nav-icon p-1.5 md:p-2 rounded-2xl transition transform mb-1 md:mb-0 md:mr-4 shrink-0 ${activeAdminView === 'stockSold' ? 'bg-emerald-100 text-emerald-700 scale-110 md:scale-100' : 'md:scale-100 md:group-hover:scale-110'}`}>
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6 md:h-5 md:w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9h18M3 9l1.285-4.5A1.5 1.5 0 015.735 3h12.53a1.5 1.5 0 011.45 1.5L21 9M3 9v10a2 2 0 002 2h14a2 2 0 002-2V9M9 21V13h6v8" />
                        </svg>
                    </div>
                    <span className="text-[10px] md:text-sm font-bold whitespace-nowrap">ស្តុកលក់ចេញ</span>
                </button>
                <button onClick={() => setActiveAdminView('stockReturn')} className={`group flex flex-col md:flex-row items-center justify-center md:justify-start w-16 md:w-full h-full md:h-auto md:p-3 md:rounded-2xl transition-all shrink-0 ${activeAdminView === 'stockReturn' ? 'text-emerald-600 md:bg-emerald-50' : 'text-slate-400 hover:bg-slate-50'}`}>
                    <div className={`nav-icon p-1.5 md:p-2 rounded-2xl transition transform mb-1 md:mb-0 md:mr-4 shrink-0 ${activeAdminView === 'stockReturn' ? 'bg-emerald-100 text-emerald-700 scale-110 md:scale-100' : 'md:scale-100 md:group-hover:scale-110'}`}>
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6 md:h-5 md:w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                        </svg>
                    </div>
                    <span className="text-[10px] md:text-sm font-bold whitespace-nowrap">ស្តុកត្រឡប់</span>
                </button>
                <button onClick={() => setActiveAdminView('stockOrders')} className={`group flex flex-col md:flex-row items-center justify-center md:justify-start w-16 md:w-full h-full md:h-auto md:p-3 md:rounded-2xl transition-all shrink-0 ${activeAdminView === 'stockOrders' ? 'text-emerald-600 md:bg-emerald-50' : 'text-slate-400 hover:bg-slate-50'}`}>
                    <div className={`nav-icon p-1.5 md:p-2 rounded-2xl transition transform mb-1 md:mb-0 md:mr-4 shrink-0 ${activeAdminView === 'stockOrders' ? 'bg-emerald-100 text-emerald-700 scale-110 md:scale-100' : 'md:scale-100 md:group-hover:scale-110'}`}>
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6 md:h-5 md:w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01" />
                        </svg>
                    </div>
                    <span className="text-[10px] md:text-sm font-bold whitespace-nowrap">ស្តុកកម្មង់</span>
                </button>
                <button onClick={() => setActiveAdminView('transactions')} className={`group flex flex-col md:flex-row items-center justify-center md:justify-start w-16 md:w-full h-full md:h-auto md:p-3 md:rounded-2xl transition-all shrink-0 ${activeAdminView === 'transactions' ? 'text-emerald-600 md:bg-emerald-50' : 'text-slate-400 hover:bg-slate-50'}`}>
                    <div className={`nav-icon p-1.5 md:p-2 rounded-2xl transition transform mb-1 md:mb-0 md:mr-4 shrink-0 ${activeAdminView === 'transactions' ? 'bg-emerald-100 text-emerald-700 scale-110 md:scale-100' : 'md:scale-100 md:group-hover:scale-110'}`}>
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6 md:h-5 md:w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" /></svg>
                    </div>
                    <span className="text-[10px] md:text-sm font-bold whitespace-nowrap">របាយការណ៍</span>
                </button>
              </>
            ) : (
              <>
                <button onClick={() => setActiveUserView('Stock Out')} className={`group flex flex-col md:flex-row items-center justify-center md:justify-start w-16 md:w-full h-full md:h-auto md:p-3 md:rounded-2xl transition-all ${activeUserView === 'Stock Out' ? 'text-emerald-600 md:bg-emerald-50' : 'text-slate-400 hover:bg-slate-50'}`}>
                    <div className={`nav-icon p-1.5 md:p-2 rounded-2xl transition transform mb-1 md:mb-0 md:mr-4 shrink-0 ${activeUserView === 'Stock Out' ? 'bg-emerald-100 text-emerald-700 scale-110 md:scale-100' : 'md:scale-100 md:group-hover:scale-110'}`}>
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6 md:h-5 md:w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14 16H5a2 2 0 01-2-2V6a2 2 0 012-2h9M14 16h4.5a1.5 1.5 0 001.5-1.5v-3.5L17 7h-3M5.5 18.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5zm13 0a2.5 2.5 0 100-5 2.5 2.5 0 000 5z" />
                        </svg>
                    </div>
                    <span className="text-[10px] md:text-sm font-bold">ស្តុកឡើងឡាន</span>
                </button>
                <button onClick={() => setActiveUserView('Stock Sold')} className={`group flex flex-col md:flex-row items-center justify-center md:justify-start w-16 md:w-full h-full md:h-auto md:p-3 md:rounded-2xl transition-all ${activeUserView === 'Stock Sold' ? 'text-emerald-600 md:bg-emerald-50' : 'text-slate-400 hover:bg-slate-50'}`}>
                    <div className={`nav-icon p-1.5 md:p-2 rounded-2xl transition transform mb-1 md:mb-0 md:mr-4 shrink-0 ${activeUserView === 'Stock Sold' ? 'bg-emerald-100 text-emerald-700 scale-110 md:scale-100' : 'md:scale-100 md:group-hover:scale-110'}`}>
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6 md:h-5 md:w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9h18M3 9l1.285-4.5A1.5 1.5 0 015.735 3h12.53a1.5 1.5 0 011.45 1.5L21 9M3 9v10a2 2 0 002 2h14a2 2 0 002-2V9M9 21V13h6v8" />
                        </svg>
                    </div>
                    <span className="text-[10px] md:text-sm font-bold">ស្តុកលក់ចេញ</span>
                </button>
                <button onClick={() => setActiveUserView('Stock Return')} className={`group flex flex-col md:flex-row items-center justify-center md:justify-start w-16 md:w-full h-full md:h-auto md:p-3 md:rounded-2xl transition-all ${activeUserView === 'Stock Return' ? 'text-emerald-600 md:bg-emerald-50' : 'text-slate-400 hover:bg-slate-50'}`}>
                    <div className={`nav-icon p-1.5 md:p-2 rounded-2xl transition transform mb-1 md:mb-0 md:mr-4 shrink-0 ${activeUserView === 'Stock Return' ? 'bg-emerald-100 text-emerald-700 scale-110 md:scale-100' : 'md:scale-100 md:group-hover:scale-110'}`}>
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6 md:h-5 md:w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                    </div>
                    <span className="text-[10px] md:text-sm font-bold whitespace-nowrap">ស្តុកត្រឡប់</span>
                </button>
                <button onClick={() => setActiveUserView('Stock Order')} className={`group flex flex-col md:flex-row items-center justify-center md:justify-start w-16 md:w-full h-full md:h-auto md:p-3 md:rounded-2xl transition-all ${activeUserView === 'Stock Order' ? 'text-emerald-600 md:bg-emerald-50' : 'text-slate-400 hover:bg-slate-50'}`}>
                    <div className={`nav-icon p-1.5 md:p-2 rounded-2xl transition transform mb-1 md:mb-0 md:mr-4 shrink-0 ${activeUserView === 'Stock Order' ? 'bg-emerald-100 text-emerald-700 scale-110 md:scale-100' : 'md:scale-100 md:group-hover:scale-110'}`}>
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6 md:h-5 md:w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01" />
                        </svg>
                    </div>
                    <span className="text-[10px] md:text-sm font-bold whitespace-nowrap">ស្តុកកម្មង់</span>
                </button>
                <button onClick={() => setActiveUserView('Stock Lost/Excess')} className={`group flex flex-col md:flex-row items-center justify-center md:justify-start w-16 md:w-full h-full md:h-auto md:p-3 md:rounded-2xl transition-all ${activeUserView === 'Stock Lost/Excess' ? 'text-purple-600 md:bg-purple-50' : 'text-slate-400 hover:bg-slate-50'}`}>
                    <div className={`nav-icon p-1.5 md:p-2 rounded-2xl transition transform mb-1 md:mb-0 md:mr-4 shrink-0 ${activeUserView === 'Stock Lost/Excess' ? 'bg-purple-100 text-purple-700 scale-110 md:scale-100' : 'md:scale-100 md:group-hover:scale-110'}`}>
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6 md:h-5 md:w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                        </svg>
                    </div>
                    <span className="text-[10px] md:text-sm font-bold whitespace-nowrap">ស្តុកបាត់/លើស</span>
                </button>
                <button onClick={() => setActiveUserView('Report')} className={`group flex flex-col md:flex-row items-center justify-center md:justify-start w-16 md:w-full h-full md:h-auto md:p-3 md:rounded-2xl transition-all ${activeUserView === 'Report' ? 'text-emerald-600 md:bg-emerald-50' : 'text-slate-400 hover:bg-slate-50'}`}>
                    <div className={`nav-icon p-1.5 md:p-2 rounded-2xl transition transform mb-1 md:mb-0 md:mr-4 shrink-0 ${activeUserView === 'Report' ? 'bg-emerald-100 text-emerald-700 scale-110 md:scale-100' : 'md:scale-100 md:group-hover:scale-110'}`}>
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6 md:h-5 md:w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
                        </svg>
                    </div>
                    <span className="text-[10px] md:text-sm font-bold whitespace-nowrap">របាយការណ៍ស្តុក</span>
                </button>
              </>
            )}
        </div>
        
        <div className="hidden md:block absolute bottom-0 w-full p-4 border-t border-slate-200/50 space-y-2">
            {isActualAdmin && (
              <button
                type="button"
                onClick={() => {
                  setSwitchUserSearch('');
                  setIsSwitchUserModalOpen(true);
                }}
                className="w-full flex items-center justify-between bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200/70 px-3.5 py-2.5 rounded-2xl text-xs font-black transition active:scale-[0.98] cursor-pointer"
              >
                <span className="flex items-center space-x-2">
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                  </svg>
                  <span>{isViewingAsUser ? 'ប្ដូរ User' : 'ចូលជា User'}</span>
                </span>
                <span className="bg-sky-200/70 text-sky-800 px-2 py-0.5 rounded-lg text-[10px] font-black">
                  {managedSubUsers.length}
                </span>
              </button>
            )}
            <button 
              type="button"
              onClick={() => setIsUserMenuOpen(true)}
              className="w-full text-left bg-slate-50 hover:bg-slate-100/80 active:scale-[0.98] p-4 rounded-2xl border border-slate-100/80 transition-all flex items-center space-x-3 group cursor-pointer"
            >
                <div className={`w-10 h-10 rounded-full text-white flex items-center justify-center font-black text-base shadow-md group-hover:scale-105 transition-transform shrink-0 ${isViewingAsUser ? 'bg-sky-600 shadow-sky-600/20' : 'bg-emerald-600 shadow-emerald-600/20'}`}>
                    {effectiveUser.username.charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                    <h4 className="text-[10px] text-slate-400 font-bold uppercase tracking-wider leading-none">{isViewingAsUser ? 'កំពុងប្រើជា' : 'គណនី'}</h4>
                    <h2 className="text-sm font-bold text-slate-700 truncate mt-1 group-hover:text-emerald-600 transition-colors">{effectiveUser.username}</h2>
                    <p className="text-[10px] text-slate-500 font-medium mt-0.5">{effectiveUser.role === 'Server' ? 'ម៉ាស៊ីនមេ (Server)' : effectiveUser.role === 'Admin' ? 'អ្នកគ្រប់គ្រង ' : 'បុគ្គលិក '}</p>
                </div>
                <div className="text-slate-400 group-hover:text-emerald-600 transition-colors">
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 transform group-hover:translate-x-0.5 transition-transform" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                    </svg>
                </div>
            </button>
        </div>
      </nav>

      {/* MAIN RIGHT AREA (Header + Content) */}
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-slate-50 order-1 md:order-2 relative">
          {/* Persistent Banner when Admin is viewing as a User */}
          {isViewingAsUser && (
            <div className="bg-sky-600 text-white px-3 md:px-4 py-1.5 flex items-center justify-between gap-2 shrink-0 z-30 shadow-sm">
              <div className="flex items-center space-x-2 min-w-0">
                <span className="w-2 h-2 rounded-full bg-amber-300 shrink-0"></span>
                <span className="text-[11px] sm:text-xs font-bold truncate">
                  កំពុងប្រើប្រាស់ជា៖ <span className="font-black underline underline-offset-2">{effectiveUser.username}</span>
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setSwitchUserSearch('');
                    setIsSwitchUserModalOpen(true);
                  }}
                  className="bg-white/15 hover:bg-white/25 text-white text-[10px] sm:text-xs font-black px-2.5 py-1 rounded-xl transition active:scale-95 cursor-pointer whitespace-nowrap"
                >
                  ប្ដូរ User
                </button>
                <button
                  type="button"
                  onClick={handleReturnToAdmin}
                  className="bg-white hover:bg-sky-50 text-sky-700 text-[10px] sm:text-xs font-black px-2.5 py-1 rounded-xl shadow-sm transition active:scale-95 cursor-pointer whitespace-nowrap"
                >
                  ត្រឡប់ទៅ Admin
                </button>
              </div>
            </div>
          )}

          {/* Sleek Mobile Header */}
          <header className={`md:hidden bg-white/95 backdrop-blur-md border-b border-slate-200/60 px-4 sm:px-5 flex items-center justify-between shrink-0 relative z-20 shadow-sm transition-all duration-300 ease-in-out ${
            isHeaderVisible 
              ? 'h-[65px] opacity-100 translate-y-0' 
              : 'h-0 opacity-0 -translate-y-full overflow-hidden border-b-0'
          }`}>
              <button 
                onClick={() => setIsUserMenuOpen(true)}
                className="flex items-center space-x-2.5 sm:space-x-3 text-left cursor-pointer group relative z-10 shrink-0"
              >
                  <div className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full border flex items-center justify-center font-black text-xs sm:text-sm shadow-sm transition-transform group-active:scale-95 ${isViewingAsUser ? 'bg-sky-100 border-sky-200 text-sky-600' : 'bg-emerald-100 border-emerald-200 text-emerald-600'}`}>
                      {effectiveUser.username.charAt(0).toUpperCase()}
                  </div>
                  <div className="hidden sm:block">
                      <h4 className="text-[10px] text-slate-400 font-bold uppercase tracking-wider leading-none">{isViewingAsUser ? 'កំពុងប្រើជា' : 'គណនី'}</h4>
                      <h2 className="text-sm font-bold text-slate-800 mt-1">{effectiveUser.username}</h2>
                  </div>
              </button>
              
              <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none text-center">
                  <h1 className="text-slate-800 font-black text-[14px] sm:text-base whitespace-nowrap">ប្រព័ន្ធ<span className="text-emerald-600">គ្រប់គ្រងទំនិញ</span></h1>
              </div>

              {isActualAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setSwitchUserSearch('');
                    setIsSwitchUserModalOpen(true);
                  }}
                  className="relative z-10 flex items-center space-x-1 bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 px-2.5 py-1.5 rounded-xl text-[10px] sm:text-xs font-black transition active:scale-95 cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                  </svg>
                  <span>ចូល User</span>
                </button>
              )}
          </header>

          <main 
            className="flex-1 flex flex-col overflow-hidden relative z-10 w-full px-2 md:px-4 pt-3 md:pt-5 pb-0 md:pb-8"
            onScroll={(e) => {
              const currentScrollY = e.currentTarget.scrollTop;
              if (currentScrollY <= 15) {
                setIsHeaderVisible(true);
              } else if (currentScrollY > lastScrollY.current + 10) {
                // Scrolling down - hide header
                setIsHeaderVisible(false);
              } else if (currentScrollY < lastScrollY.current - 10) {
                // Scrolling up - show header
                setIsHeaderVisible(true);
              }
              lastScrollY.current = currentScrollY;
            }}
          >
            <AnimatePresence mode="wait">
              <motion.div 
                key={`${effectiveUser.id}-${effectiveUser.role}`}
                initial={{ opacity: 0, y: 10, scale: 0.99 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -10, scale: 0.99 }}
                transition={{ duration: 0.2, ease: "easeInOut" }}
                className="w-full h-full flex flex-col min-h-0 overflow-hidden"
              >
                {effectiveUser.role === 'Admin' || effectiveUser.role === 'Server' ? (
                  <AdminDashboard 
                    currentUser={effectiveUser}
                    users={users} 
                    setUsers={setUsers} 
                    transactions={transactions} 
                    products={getManagedProducts()}
                    stockOrders={stockOrders}
                    activeTab={activeAdminView}
                    isAIScannerModalOpen={isAIScannerModalOpen}
                    setIsAIScannerModalOpen={setIsAIScannerModalOpen}
                    onSwitchToUser={isActualAdmin ? handleSwitchToUser : undefined}
                  />
                ) : (
                  <UserDashboard 
                    currentUser={effectiveUser} 
                    transactions={transactions} 
                    setTransactions={setTransactions} 
                    products={getManagedProducts()}
                    stockOrders={stockOrders}
                    activeTab={activeUserView}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          </main>
      </div>

      {isUserMenuOpen && createPortal(
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-[60] animate-in fade-in duration-200">
          <div className="bg-white rounded-[28px] w-full max-w-sm shadow-2xl overflow-hidden p-6 relative border border-slate-100 animate-in zoom-in-95 duration-200">
            <button
              onClick={() => setIsUserMenuOpen(false)}
              className="absolute top-5 right-5 text-slate-400 hover:text-slate-600 hover:bg-slate-50 p-2 rounded-full transition cursor-pointer"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
              </svg>
            </button>
            <div className="flex flex-col items-center mb-5">
                <div className={`w-16 h-16 rounded-full border flex items-center justify-center font-black text-2xl shadow-sm mb-3 ${isViewingAsUser ? 'bg-sky-100 border-sky-200 text-sky-600' : 'bg-emerald-100 border-emerald-200 text-emerald-600'}`}>
                    {effectiveUser.username.charAt(0).toUpperCase()}
                </div>
                <h3 className="text-lg font-black text-slate-800">{effectiveUser.username}</h3>
                <p className="text-xs text-slate-500 font-bold mt-1">តួនាទី៖ {effectiveUser.role === 'Server' ? 'ម៉ាស៊ីនមេ (Server)' : effectiveUser.role === 'Admin' ? 'អ្នកគ្រប់គ្រង ' : 'បុគ្គលិក '}</p>
                {isViewingAsUser && (
                  <p className="text-[10px] text-sky-600 font-bold mt-1 bg-sky-50 px-2.5 py-0.5 rounded-full border border-sky-100">
                    ចូលប្រើដោយ៖ {currentUser.username}
                  </p>
                )}
            </div>
            
            {isActualAdmin && !isViewingAsUser && (
              <div className="space-y-2 mb-5 border-t border-b border-slate-100 py-3.5 w-full">
                <p className="text-[10px] font-black text-slate-400 mb-2 uppercase tracking-wider px-2">ការគ្រប់គ្រងប្រព័ន្ធ</p>
                
                <button 
                  type="button"
                  onClick={() => {
                    setActiveAdminView('dashboard');
                    setIsUserMenuOpen(false);
                  }} 
                  className={`w-full flex items-center p-2.5 rounded-2xl transition-all cursor-pointer ${
                    activeAdminView === 'dashboard' 
                      ? 'text-emerald-700 bg-emerald-50 border border-emerald-100/50' 
                      : 'text-slate-600 hover:bg-slate-50 border border-transparent'
                  }`}
                >
                  <div className={`p-1.5 rounded-xl mr-3 ${
                    activeAdminView === 'dashboard' 
                      ? 'bg-emerald-100 text-emerald-700' 
                      : 'bg-slate-100 text-slate-500'
                  }`}>
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 3.055A9.001 9.001 0 1020.945 13H11V3.055z" />
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20.488 9H15V3.512A9.025 9.025 0 0120.488 9z" />
                    </svg>
                  </div>
                  <span className="text-xs font-black">Dashboard ក្រាប</span>
                </button>

                <button 
                  type="button"
                  onClick={() => {
                    setActiveAdminView('users');
                    setIsUserMenuOpen(false);
                  }} 
                  className={`w-full flex items-center p-2.5 rounded-2xl transition-all cursor-pointer ${
                    activeAdminView === 'users' 
                      ? 'text-emerald-700 bg-emerald-50 border border-emerald-100/50' 
                      : 'text-slate-600 hover:bg-slate-50 border border-transparent'
                  }`}
                >
                  <div className={`p-1.5 rounded-xl mr-3 ${
                    activeAdminView === 'users' 
                      ? 'bg-emerald-100 text-emerald-700' 
                      : 'bg-slate-100 text-slate-500'
                  }`}>
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" />
                    </svg>
                  </div>
                  <span className="text-xs font-black">បញ្ជីអ្នកប្រើប្រាស់ </span>
                </button>

                <button 
                  type="button"
                  onClick={() => {
                    setActiveAdminView('products');
                    setIsUserMenuOpen(false);
                  }} 
                  className={`w-full flex items-center p-2.5 rounded-2xl transition-all cursor-pointer ${
                    activeAdminView === 'products' 
                      ? 'text-emerald-700 bg-emerald-50 border border-emerald-100/50' 
                      : 'text-slate-600 hover:bg-slate-50 border border-transparent'
                  }`}
                >
                  <div className={`p-1.5 rounded-xl mr-3 ${
                    activeAdminView === 'products' 
                      ? 'bg-emerald-100 text-emerald-700' 
                      : 'bg-slate-100 text-slate-500'
                  }`}>
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
                    </svg>
                  </div>
                  <span className="text-xs font-black">គ្រប់គ្រងមុខទំនិញ </span>
                </button>

                <button 
                  type="button"
                  onClick={() => {
                    setActiveAdminView('warehouse');
                    setIsUserMenuOpen(false);
                  }} 
                  className={`w-full flex items-center p-2.5 rounded-2xl transition-all cursor-pointer ${
                    activeAdminView === 'warehouse' 
                      ? 'text-emerald-700 bg-emerald-50 border border-emerald-100/50' 
                      : 'text-slate-600 hover:bg-slate-50 border border-transparent'
                  }`}
                >
                  <div className={`p-1.5 rounded-xl mr-3 ${
                    activeAdminView === 'warehouse' 
                      ? 'bg-emerald-100 text-emerald-700' 
                      : 'bg-slate-100 text-slate-500'
                  }`}>
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
                    </svg>
                  </div>
                  <span className="text-xs font-black">ស្តុកឃ្លាំង </span>
                </button>
                <button 
                  type="button"
                  onClick={() => {
                    setIsUserMenuOpen(false);
                    setIsAIScannerModalOpen(true);
                  }} 
                  className={`w-full flex items-center p-2.5 rounded-2xl transition-all cursor-pointer text-sky-600 bg-sky-50 border border-sky-100`}
                >
                  <div className={`p-1.5 rounded-xl mr-3 bg-sky-100 text-sky-600`}>
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                    </svg>
                  </div>
                  <span className="text-xs font-black">បញ្ចូលឯកសារ (AI)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsUserMenuOpen(false);
                    setSwitchUserSearch('');
                    setIsSwitchUserModalOpen(true);
                  }}
                  className="w-full flex items-center justify-between p-2.5 rounded-2xl transition-all cursor-pointer text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-100"
                >
                  <span className="flex items-center">
                    <span className="p-1.5 rounded-xl mr-3 bg-indigo-100 text-indigo-700">
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                      </svg>
                    </span>
                    <span className="text-xs font-black">ចូលប្រើជា User</span>
                  </span>
                  <span className="bg-indigo-200/70 text-indigo-800 px-2 py-0.5 rounded-lg text-[10px] font-black">{managedSubUsers.length}</span>
                </button>
              </div>
            )}

            <div className="space-y-2.5">
              {isActualAdmin && isViewingAsUser && (
                <>
                  <button
                    type="button"
                    onClick={handleReturnToAdmin}
                    className="w-full bg-emerald-600 hover:bg-emerald-700 text-white p-3 rounded-2xl text-xs font-black transition active:scale-95 flex items-center justify-center space-x-2 cursor-pointer shadow-md shadow-emerald-600/20"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
                    </svg>
                    <span>ត្រឡប់ទៅ Admin ({currentUser.username})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsUserMenuOpen(false);
                      setSwitchUserSearch('');
                      setIsSwitchUserModalOpen(true);
                    }}
                    className="w-full bg-sky-50 hover:bg-sky-100 text-sky-700 p-3 rounded-2xl text-xs font-black transition active:scale-95 flex items-center justify-center space-x-2 cursor-pointer border border-sky-100"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                    </svg>
                    <span>ប្ដូរទៅ User ផ្សេង</span>
                  </button>
                </>
              )}
              <button 
                type="button"
                onClick={handleLogout} 
                className="w-full bg-rose-50 hover:bg-rose-100 text-rose-600 p-3 rounded-2xl text-xs font-black transition active:scale-95 flex items-center justify-center space-x-2 cursor-pointer"
              >
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4.5 w-4.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" /></svg>
                  <span>ចាកចេញពីគណនី </span>
              </button>
              <button
                type="button"
                onClick={() => setIsUserMenuOpen(false)}
                className="w-full hover:bg-slate-50 border border-slate-200 text-slate-500 font-bold text-xs py-3 rounded-2xl transition active:scale-95 cursor-pointer"
              >
                បិទផ្ទាំងនេះ (Close)
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Switch User Modal (Admin/Server only - instant access without login) */}
      {isSwitchUserModalOpen && isActualAdmin && createPortal(
        <div
          className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-[70] animate-in fade-in duration-200"
          onClick={() => setIsSwitchUserModalOpen(false)}
        >
          <div
            className="bg-white rounded-[28px] w-full max-w-md max-h-[85vh] shadow-2xl overflow-hidden flex flex-col border border-slate-100 animate-in zoom-in-95 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-5 border-b border-slate-100 flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-base sm:text-lg font-black text-slate-800">ជ្រើសរើស User ដើម្បីចូលប្រើ</h3>
                <p className="text-[11px] text-slate-500 font-medium mt-0.5">
                  ចុចលើឈ្មោះដើម្បីចូលប្រើដោយមិនចាំបាច់ Login ({managedSubUsers.length})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsSwitchUserModalOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-full transition cursor-pointer"
              >
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                  <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                </svg>
              </button>
            </div>

            {managedSubUsers.length > 0 && (
              <div className="px-5 pt-4 pb-2 shrink-0">
                <input
                  type="text"
                  value={switchUserSearch}
                  onChange={(e) => setSwitchUserSearch(e.target.value)}
                  placeholder="ស្វែងរកឈ្មោះ លេខទូរសព្ទ ឬផ្លាកលេខឡាន..."
                  className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-4 py-2.5 text-xs sm:text-sm font-bold text-slate-700 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 transition"
                />
              </div>
            )}

            <div className="flex-1 overflow-y-auto custom-scroll p-4 space-y-2">
              {filteredSwitchUsers.length === 0 ? (
                <div className="text-center py-10 text-slate-400 text-xs font-bold">
                  {managedSubUsers.length === 0
                    ? 'មិនទាន់មាន User ស្ថិតក្រោមគណនីរបស់អ្នកទេ'
                    : 'រកមិនឃើញ User ដែលត្រូវនឹងការស្វែងរកទេ'}
                </div>
              ) : (
                filteredSwitchUsers.map(u => {
                  const isActive = isViewingAsUser && effectiveUser.id === u.id;
                  const metaParts = [u.phone, u.carPlate, u.salesArea].filter(Boolean);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => handleSwitchToUser(u)}
                      className={`w-full flex items-center justify-between p-3 rounded-2xl border transition active:scale-[0.98] cursor-pointer text-left ${
                        isActive
                          ? 'bg-sky-50 border-sky-300 text-sky-900 shadow-sm'
                          : 'bg-white hover:bg-slate-50 border-slate-100 hover:border-sky-200 text-slate-800'
                      }`}
                    >
                      <div className="flex items-center space-x-3 min-w-0">
                        <div className={`w-10 h-10 rounded-full flex items-center justify-center font-black text-sm shrink-0 ${
                          isActive
                            ? 'bg-sky-600 text-white'
                            : u.role === 'Admin'
                              ? 'bg-amber-100 text-amber-700'
                              : 'bg-emerald-100 text-emerald-700'
                        }`}>
                          {u.username.charAt(0).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-black truncate">{u.username}</span>
                            {currentUser.role === 'Server' && (
                              <span className={`px-1.5 py-0.5 rounded-md text-[9px] font-black shrink-0 ${
                                u.role === 'Admin' ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'
                              }`}>
                                {u.role === 'Admin' ? 'Admin' : 'User'}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500 font-medium truncate">
                            {metaParts.length > 0 ? metaParts.join(' • ') : 'គណនីបុគ្គលិកលក់'}
                          </p>
                        </div>
                      </div>
                      <span className={`text-[10px] font-black px-2.5 py-1 rounded-xl shrink-0 ml-2 ${
                        isActive ? 'bg-sky-200 text-sky-800' : 'bg-slate-100 text-slate-600'
                      }`}>
                        {isActive ? 'កំពុងប្រើ' : 'ចូលប្រើ'}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="p-4 border-t border-slate-100 bg-slate-50/50 flex gap-2 shrink-0">
              {isViewingAsUser && (
                <button
                  type="button"
                  onClick={handleReturnToAdmin}
                  className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs py-3 rounded-2xl transition active:scale-95 cursor-pointer"
                >
                  ត្រឡប់ទៅ Admin
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsSwitchUserModalOpen(false)}
                className="flex-1 bg-white hover:bg-slate-100 border border-slate-200 text-slate-600 font-bold text-xs py-3 rounded-2xl transition active:scale-95 cursor-pointer"
              >
                បិទ
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
