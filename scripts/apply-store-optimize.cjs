// 给 store.tsx 安装「按字段追踪的细粒度 useApp」+ 相同状态跳过更新
const fs = require("fs");
const file = "D:/AI/开发/PlumeDrive/packages/web/src/store.tsx";
let s = fs.readFileSync(file, "utf8");

// 1. 替换状态 setTasks / setMcpStatus 调用（定义行是 `const [tasks, setTasks] = useState` 不含括号调用，安全）
s = s.split("setTasks(").join("setTasksSmart(");
s = s.split("setMcpStatus(").join("setMcpStatusSmart(");

// 2. 注入智能 setter 与比较函数（放在 state 声明之后，内部调用原始 setTasks/setMcpStatus）
const anchor = "  const [accountModal, setAccountModal] = useState<AccountModalState>({ open: false });";
if (!s.includes(anchor)) throw new Error("anchor state not found");
const helpers = `
  const setTasksSmart = useCallback<typeof setTasks>((action) => {
    setTasks((prev) => {
      const next = typeof action === "function" ? (action as (p: typeof prev) => typeof prev)(prev) : action;
      if (prev.length !== next.length) return next;
      for (let i = 0; i < prev.length; i++) {
        const a = prev[i], b = next[i];
        if (!a || !b || a.id !== b.id || a.status !== b.status || a.receivedBytes !== b.receivedBytes ||
            a.totalBytes !== b.totalBytes || a.error !== b.error || Math.round(a.speedBps || 0) !== Math.round(b.speedBps || 0)) return next;
      }
      return prev;
    });
  }, []);

  const setMcpStatusSmart = useCallback<typeof setMcpStatus>((action) => {
    setMcpStatus((prev) => {
      const next = typeof action === "function" ? (action as (p: typeof prev) => typeof prev)(prev) : action;
      if (prev.enabled !== next.enabled || prev.url !== next.url || prev.toolCount !== next.toolCount) return next;
      const pa = prev.logs || [], pb = next.logs || [];
      const sameLogs = pa.length === pb.length && (pa.length === 0 || (pa[0]?.id === pb[0]?.id && pa[pa.length - 1]?.id === pb[pb.length - 1]?.id));
      const sameTools = (prev.tools?.length || 0) === (next.tools?.length || 0);
      return sameLogs && sameTools ? prev : next;
    });
  }, []);
`;
s = s.replace(anchor, anchor + "\n" + helpers);

// 3. 把 Context 改为稳定桥对象（context 本身永不因状态更新而改变）
const ctxDecl = "const AppContext = createContext<AppContextValue | null>(null);";
if (!s.includes(ctxDecl)) throw new Error("ctxDecl not found");
s = s.replace(ctxDecl, `interface StoreBridge {
  get(): AppContextValue;
  subscribe(fn: (next: AppContextValue, prev: AppContextValue) => void): () => void;
}
const AppContext = createContext<StoreBridge | null>(null);`);

const bottomStart = s.indexOf("  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;");
if (bottomStart < 0) throw new Error("bottom provider return not found");
const newBottom = `  const listenersRef = useRef(new Set<(next: AppContextValue, prev: AppContextValue) => void>());
  const liveValueRef = useRef<AppContextValue>(value);
  liveValueRef.current = value;
  const prevValueRef = useRef<AppContextValue>(value);

  const bridge = useMemo<StoreBridge>(() => ({
    get: () => liveValueRef.current,
    subscribe: (fn) => {
      listenersRef.current.add(fn);
      return () => { listenersRef.current.delete(fn); };
    },
  }), []);

  useEffect(() => {
    const prev = prevValueRef.current;
    if (prev === value) return;
    prevValueRef.current = value;
    for (const fn of listenersRef.current) fn(value, prev);
  });

  return <AppContext.Provider value={bridge}>{children}</AppContext.Provider>;
}

/**
 * 按字段访问追踪的细粒度订阅 Hook：
 * 组件只订阅它在 render 期间读取过的 state 字段；未读取的字段（如下载速度、MCP 日志）变化时不再触发重渲染。
 * Proxy 的 get 始终从 liveValueRef 读取最新值，事件回调里也不会读到过期闭包数据。
 */
export function useApp(): AppContextValue {
  const bridge = useContext(AppContext);
  if (!bridge) throw new Error("useApp 必须在 <AppProvider> 内部使用");

  const keysRef = useRef<Set<string>>(new Set());
  const [, force] = useState(0);
  keysRef.current = new Set();

  useEffect(() => {
    return bridge.subscribe((next, prev) => {
      for (const key of keysRef.current) {
        if (!Object.is((next as Record<string, unknown>)[key], (prev as Record<string, unknown>)[key])) {
          force((n) => n + 1);
          return;
        }
      }
    });
  }, [bridge]);

  return useMemo(() => new Proxy({} as AppContextValue, {
    get(_target, prop) {
      if (typeof prop === "string") keysRef.current.add(prop);
      return (bridge.get() as unknown as Record<string, unknown>)[prop];
    },
    has(_target, prop) {
      return typeof prop === "string" && prop in bridge.get();
    },
    ownKeys() {
      return Reflect.ownKeys(bridge.get() as object);
    },
    getOwnPropertyDescriptor(_target, prop) {
      if (prop in bridge.get()) return { enumerable: true, configurable: true };
      return undefined;
    },
  }), [bridge]);
}
`;
s = s.slice(0, bottomStart) + newBottom;
fs.writeFileSync(file, s, "utf8");
console.log("store.tsx optimized OK, length:", s.length);

// 4. favicon 换成新 PNG 图标
const htmlFile = "D:/AI/开发/PlumeDrive/packages/web/index.html";
let html = fs.readFileSync(htmlFile, "utf8");
html = html.replace(/<link rel="icon"[^>]*>/, '<link rel="icon" type="image/png" href="./icon.png" />');
fs.writeFileSync(htmlFile, html, "utf8");
console.log("index.html favicon updated");
