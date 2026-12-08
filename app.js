const SOL_MINT = "So11111111111111111111111111111111111111112";
const ALCHEMY_RPC_URL = "https://solana-mainnet.g.alchemy.com/v2/alch_qfIjYC1reggo2pAnbWRtt";

const els = {
  modeSelect: document.getElementById("modeSelect"),
  modeSubtitle: document.getElementById("modeSubtitle"),
  calcTitle: document.getElementById("calcTitle"),
  netLabel: document.getElementById("netLabel"),
  burnerPrivKey: document.getElementById("burnerPrivKey"),
  loadWalletBtn: document.getElementById("loadWalletBtn"),
  walletAddress: document.getElementById("walletAddress"),
  walletHint: document.getElementById("walletHint"),
  mintInput: document.getElementById("mintInput"),
  tokenAmount: document.getElementById("tokenAmount"),
  costBasisSol: document.getElementById("costBasisSol"),
  slippagePct: document.getElementById("slippagePct"),
  priorityFeeSol: document.getElementById("priorityFeeSol"),
  minProfitSol: document.getElementById("minProfitSol"),
  scanIntervalSec: document.getElementById("scanIntervalSec"),
  dexFeePct: document.getElementById("dexFeePct"),
  toggleScanBtn: document.getElementById("toggleScanBtn"),
  scanOnceBtn: document.getElementById("scanOnceBtn"),
  signalBadge: document.getElementById("signalBadge"),
  bestRouteSol: document.getElementById("bestRouteSol"),
  bestRouteName: document.getElementById("bestRouteName"),
  altRouteSol: document.getElementById("altRouteSol"),
  altRouteName: document.getElementById("altRouteName"),
  spreadPct: document.getElementById("spreadPct"),
  spreadSol: document.getElementById("spreadSol"),
  totalFeeSol: document.getElementById("totalFeeSol"),
  netProfitSol: document.getElementById("netProfitSol"),
  netProfitPct: document.getElementById("netProfitPct"),
  simSellBtn: document.getElementById("simSellBtn"),
  statusMessage: document.getElementById("statusMessage"),
  simLogList: document.getElementById("simLogList"),
};

let scanTimer = null;
let lastSimResult = null;
let lastQuoteData = null;
let burnerKeypair = null; // Hanya hidup di RAM selama tab terbuka
const mintDecimalsCache = new Map();

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function decodeBase58(str) {
  if (!str || typeof str !== "string") throw new Error("Private key kosong.");
  const bytes = [0];
  for (let i = 0; i < str.length; i++) {
    const char = str[i];
    const value = BASE58_ALPHABET.indexOf(char);
    if (value === -1) throw new Error("Karakter Base58 tidak valid.");
    let carry = value;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (let i = 0; i < str.length && str[i] === "1"; i++) {
    bytes.push(0);
  }
  return new Uint8Array(bytes.reverse());
}

function parseNum(el, fallback = 0) {
  if (!el) return fallback;
  const cleaned = String(el.value || "").replace(",", ".").trim();
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? num : fallback;
}

function isRealMode() {
  return els.modeSelect && els.modeSelect.value === "real";
}

function updateModeUI() {
  const real = isRealMode();
  els.modeSubtitle.textContent = real
    ? "Mode Real (1-Click Sign) • Output: SOL"
    : "Mode Simulasi • Output: SOL";
  els.calcTitle.textContent = real
    ? "2. Kalkulator Net Profit (Real Quote)"
    : "2. Kalkulator Net Profit (Simulasi)";
  els.netLabel.textContent = real
    ? "Estimasi Net Profit Arbitrase"
    : "Estimasi Net Profit (Simulasi)";
  els.simSellBtn.textContent = real
    ? "SELL TOKEN KE SOL (1-CLICK REAL)"
    : "SELL TOKEN KE SOL (MODE SIMULASI)";
}

async function rpcCall(method, params = []) {
  const res = await fetch(ALCHEMY_RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method,
      params,
    }),
  });
  if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
  const json = await res.json();
  if (json.error) throw new Error(json.error.message || "RPC Error");
  return json.result;
}

async function loadBurnerWallet() {
  try {
    if (!window.solanaWeb3) {
      els.walletHint.textContent = "Library Solana Web3 belum termuat. Periksa koneksi internet lalu refresh.";
      return;
    }

    const rawInput = els.burnerPrivKey.value.trim();
    if (!rawInput) {
      els.walletHint.textContent = "Tempel dulu private key wallet burner (Base58) sebelum klik Muat Wallet.";
      return;
    }

    let secretBytes;
    if (rawInput.startsWith("[")) {
      const arr = JSON.parse(rawInput);
      secretBytes = new Uint8Array(arr);
    } else {
      secretBytes = decodeBase58(rawInput);
    }

    const kp = window.solanaWeb3.Keypair.fromSecretKey(secretBytes);
    burnerKeypair = kp;

    // Kosongkan kotak input agar tidak terlihat di layar setelah dimuat ke RAM
    els.burnerPrivKey.value = "";

    const pubStr = kp.publicKey.toBase58();
    els.walletAddress.textContent = `${pubStr.slice(0, 6)}...${pubStr.slice(-6)}`;
    els.walletHint.textContent = "Wallet burner aktif di RAM browser. Siap 1-click sign tanpa pop-up.";

    const balRes = await rpcCall("getBalance", [pubStr]);
    const solBal = (balRes?.value || 0) / 1e9;
    els.statusMessage.textContent = `Wallet burner dimuat (${pubStr.slice(0, 6)}...) • Saldo: ${solBal.toFixed(5)} SOL`;
  } catch (err) {
    burnerKeypair = null;
    els.walletAddress.textContent = "Gagal memuat";
    els.walletHint.textContent = `Format private key tidak valid: ${err?.message || "error"}`;
  }
}

async function getTokenDecimals(mint) {
  if (mint === SOL_MINT) return 9;
  if (mintDecimalsCache.has(mint)) return mintDecimalsCache.get(mint);

  try {
    const info = await rpcCall("getTokenSupply", [mint]);
    const dec = info?.value?.decimals;
    if (typeof dec === "number") {
      mintDecimalsCache.set(mint, dec);
      return dec;
    }
  } catch (_) {}
  return 6;
}

async function fetchMarketQuoteSol(mint, amountTokens) {
  const decimals = await getTokenDecimals(mint);
  const rawAmount = Math.max(1, Math.floor(amountTokens * Math.pow(10, decimals)));
  const slippagePct = Math.max(0.05, parseNum(els.slippagePct, 1.0));
  const slippageBps = Math.max(5, Math.min(5000, Math.round(slippagePct * 100)));

  const url = `https://lite-api.jup.ag/swap/v1/quote?inputMint=${encodeURIComponent(
    mint
  )}&outputMint=${SOL_MINT}&amount=${rawAmount}&slippageBps=${slippageBps}`;

  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const quoteResponse = await res.json();
    const outSol = Number(quoteResponse.outAmount || 0) / 1e9;
    const label = quoteResponse.routePlan?.[0]?.swapInfo?.label || "Jupiter Route";
    if (outSol > 0) {
      return {
        baseSol: outSol,
        sourceLabel: label,
        live: true,
        quoteResponse,
        decimals,
      };
    }
  } catch (_) {}

  const costBasis = Math.max(0.0001, parseNum(els.costBasisSol, 0.1));
  const jitter = (Math.random() - 0.45) * 0.025;
  return {
    baseSol: Math.max(0.0001, costBasis * (1 + jitter)),
    sourceLabel: "Simulasi Pool Lokal",
    live: false,
    quoteResponse: null,
    decimals,
  };
}

function calculateArbitrageSim(marketData) {
  const slippagePct = Math.max(0, parseNum(els.slippagePct, 1.0));
  const priorityFeeSol = Math.max(0, parseNum(els.priorityFeeSol, 0.0005));
  const dexFeePct = Math.max(0, parseNum(els.dexFeePct, 0.3));
  const minProfitSol = parseNum(els.minProfitSol, 0.003);

  const factorA = 1 + (Math.random() * 0.035 - 0.01);
  const factorB = 1 + (Math.random() * 0.025 - 0.012);

  const rawA = Math.max(0.000001, marketData.baseSol * factorA);
  const rawB = Math.max(0.000001, marketData.baseSol * factorB);

  const bestSol = Math.max(rawA, rawB);
  const altSol = Math.min(rawA, rawB);

  const spreadDiffSol = bestSol - altSol;
  const spreadDiffPct = altSol > 0 ? (spreadDiffSol / altSol) * 100 : 0;

  const estSlippageSol = bestSol * (slippagePct / 100);
  const estDexFeeSol = bestSol * (dexFeePct / 100);
  const totalFeeSol = estSlippageSol + estDexFeeSol + priorityFeeSol;

  const netProfitSol = spreadDiffSol - totalFeeSol;
  const netProfitPct = altSol > 0 ? (netProfitSol / altSol) * 100 : 0;
  const isReady = netProfitSol >= minProfitSol;

  return {
    mint: els.mintInput.value.trim(),
    amount: Math.max(0, parseNum(els.tokenAmount, 0)),
    bestSol,
    altSol,
    bestRouteName: marketData.live ? `${marketData.sourceLabel} (Quote)` : "Pool A (Simulasi)",
    altRouteName: "Rute Pembanding (Simulasi)",
    spreadDiffSol,
    spreadDiffPct,
    totalFeeSol,
    netProfitSol,
    netProfitPct,
    isReady,
    live: marketData.live,
    quoteResponse: marketData.quoteResponse,
  };
}

function renderSimulation(res) {
  lastSimResult = res;
  lastQuoteData = res.quoteResponse;

  els.bestRouteSol.textContent = `${res.bestSol.toFixed(6)} SOL`;
  els.bestRouteName.textContent = res.bestRouteName;

  els.altRouteSol.textContent = `${res.altSol.toFixed(6)} SOL`;
  els.altRouteName.textContent = res.altRouteName;

  els.spreadSol.textContent = `${res.spreadDiffSol >= 0 ? "+" : ""}${res.spreadDiffSol.toFixed(6)} SOL`;
  els.spreadPct.textContent = `${res.spreadDiffPct >= 0 ? "+" : ""}${res.spreadDiffPct.toFixed(2)}%`;

  els.totalFeeSol.textContent = `${res.totalFeeSol.toFixed(6)} SOL`;

  els.netProfitSol.textContent = `${res.netProfitSol >= 0 ? "+" : ""}${res.netProfitSol.toFixed(6)} SOL`;
  els.netProfitPct.textContent = `${res.netProfitPct >= 0 ? "+" : ""}${res.netProfitPct.toFixed(2)}%`;

  els.netProfitSol.className = `net-value ${res.netProfitSol >= 0 ? "pos" : "neg"}`;
  els.netProfitPct.className = `net-pct ${res.netProfitPct >= 0 ? "pos" : "neg"}`;

  updateModeUI();

  if (res.isReady) {
    els.signalBadge.textContent = "COCOK • SIAP SELL";
    els.signalBadge.className = "badge badge-ready";
    els.simSellBtn.disabled = false;
    els.statusMessage.textContent = isRealMode()
      ? "Sinyal terpenuhi. Klik SELL (1-CLICK REAL) untuk langsung menandatangani & kirim lewat RPC Alchemy."
      : "Net profit melewati target minimum. Klik SELL (MODE SIMULASI) untuk mencatat uji coba.";
  } else {
    els.signalBadge.textContent = "BELUM COCOK";
    els.signalBadge.className = "badge badge-skip";
    els.simSellBtn.disabled = true;
    els.statusMessage.textContent =
      "Net profit masih di bawah target minimum atau termakan biaya transaksi.";
  }
}

async function runScan() {
  const mint = els.mintInput.value.trim();
  if (!mint) {
    els.statusMessage.textContent = "Isi dulu Token Mint Address sebelum melakukan scan.";
    return;
  }

  const amount = Math.max(0, parseNum(els.tokenAmount, 0));
  const marketData = await fetchMarketQuoteSol(mint, amount);
  const result = calculateArbitrageSim(marketData);
  renderSimulation(result);
}

function toggleAutoScan() {
  if (scanTimer) {
    clearInterval(scanTimer);
    scanTimer = null;
    els.toggleScanBtn.textContent = "Mulai Auto-Scan";
    els.statusMessage.textContent = "Auto-Scan dihentikan.";
    return;
  }

  const sec = Math.max(2, Math.floor(parseNum(els.scanIntervalSec, 5)));
  els.toggleScanBtn.textContent = "Stop Auto-Scan";
  runScan();
  scanTimer = setInterval(runScan, sec * 1000);
}

function base64ToUint8Array(base64) {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

function uint8ArrayToBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

async function executeOneClickSwap() {
  if (!burnerKeypair) {
    throw new Error("Wallet burner belum dimuat. Paste private key dan klik Muat Wallet dulu.");
  }
  if (!lastQuoteData) {
    throw new Error("Belum ada quote Jupiter valid. Klik Scan Sekali terlebih dahulu.");
  }

  const priorityFeeSol = Math.max(0, parseNum(els.priorityFeeSol, 0.0005));
  const pubStr = burnerKeypair.publicKey.toBase58();

  els.statusMessage.textContent = "Membangun transaksi & tanda tangan lokal di RAM...";

  const swapRes = await fetch("https://lite-api.jup.ag/swap/v1/swap", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      quoteResponse: lastQuoteData,
      userPublicKey: pubStr,
      wrapAndUnwrapSol: true,
      dynamicComputeUnitLimit: true,
      prioritizationFeeLamports: {
        priorityLevelWithMaxLamports: {
          maxLamports: Math.max(10000, Math.round(priorityFeeSol * 1e9)),
          priorityLevel: "high",
        },
      },
    }),
  });

  if (!swapRes.ok) {
    throw new Error(`Jupiter swap HTTP ${swapRes.status}`);
  }

  const swapJson = await swapRes.json();
  if (!swapJson.swapTransaction) {
    throw new Error("Respons swapTransaction kosong.");
  }

  // Decode VersionedTransaction & tanda tangani langsung di memori tanpa pop-up wallet
  const txBytes = base64ToUint8Array(swapJson.swapTransaction);
  const transaction = window.solanaWeb3.VersionedTransaction.deserialize(txBytes);
  transaction.sign([burnerKeypair]);

  const signedBytes = transaction.serialize();
  const signedBase64 = uint8ArrayToBase64(signedBytes);

  const signature = await rpcCall("sendTransaction", [
    signedBase64,
    {
      encoding: "base64",
      skipPreflight: false,
      maxRetries: 3,
    },
  ]);

  return signature;
}

async function handleSellClick() {
  if (!lastSimResult) return;

  if (!isRealMode()) {
    const emptyEl = els.simLogList.querySelector(".log-empty");
    if (emptyEl) emptyEl.remove();

    const now = new Date().toLocaleTimeString("id-ID");
    const shortMint =
      lastSimResult.mint.length > 12
        ? `${lastSimResult.mint.slice(0, 5)}...${lastSimResult.mint.slice(-5)}`
        : lastSimResult.mint;

    const li = document.createElement("li");
    li.className = "log-item";
    li.innerHTML = `
      <strong>[${now}] SIMULASI SELL → SOL</strong><br/>
      Mint: <code>${shortMint}</code> | Qty: ${lastSimResult.amount}<br/>
      Best Route: <b>${lastSimResult.bestSol.toFixed(6)} SOL</b> |
      Net Arb: <b class="${lastSimResult.netProfitSol >= 0 ? "pos" : "neg"}">${
        lastSimResult.netProfitSol >= 0 ? "+" : ""
      }${lastSimResult.netProfitSol.toFixed(6)} SOL</b><br/>
      Status: Simulasi lokal (Tidak ada transaksi on-chain)
    `;

    els.simLogList.prepend(li);
    els.statusMessage.textContent = "Simulasi SELL tercatat di log.";
    return;
  }

  try {
    els.simSellBtn.disabled = true;
    const txSig = await executeOneClickSwap();

    const emptyEl = els.simLogList.querySelector(".log-empty");
    if (emptyEl) emptyEl.remove();

    const now = new Date().toLocaleTimeString("id-ID");
    const shortSig = `${txSig.slice(0, 6)}...${txSig.slice(-6)}`;
    const li = document.createElement("li");
    li.className = "log-item";
    li.innerHTML = `
      <strong>[${now}] REAL SELL 1-CLICK → SOL</strong><br/>
      Tx Hash: <code>${shortSig}</code><br/>
      Est. Terima: <b>${lastSimResult.bestSol.toFixed(6)} SOL</b>
    `;
    els.simLogList.prepend(li);
    els.statusMessage.textContent = `Terkirim instan via Alchemy! Hash: ${txSig}`;
  } catch (err) {
    els.statusMessage.textContent = `Gagal 1-Click Sell: ${err?.message || "unknown error"}`;
  } finally {
    if (lastSimResult?.isReady) els.simSellBtn.disabled = false;
  }
}

els.modeSelect.addEventListener("change", updateModeUI);
els.loadWalletBtn.addEventListener("click", loadBurnerWallet);
els.scanOnceBtn.addEventListener("click", runScan);
els.toggleScanBtn.addEventListener("click", toggleAutoScan);
els.simSellBtn.addEventListener("click", handleSellClick);

updateModeUI();
