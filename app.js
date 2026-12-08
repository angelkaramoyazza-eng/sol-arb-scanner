const SOL_MINT = "So11111111111111111111111111111111111111112";
const ALCHEMY_RPC_URL = "https://solana-mainnet.g.alchemy.com/v2/alch_qfIjYC1reggo2pAnbWRtt";

const els = {
  connectWalletBtn: document.getElementById("connectWalletBtn"),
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
let connectedPubkey = null;
let isRealMode = false; // Ubah ke true bila ingin mengaktifkan alur transaksi nyata lewat wallet
const mintDecimalsCache = new Map();

function parseNum(el, fallback = 0) {
  if (!el) return fallback;
  const cleaned = String(el.value || "").replace(",", ".").trim();
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? num : fallback;
}

function getSolanaProvider() {
  if (window.phantom?.solana?.isPhantom) return window.phantom.solana;
  if (window.solflare?.isSolflare) return window.solflare;
  if (window.solana) return window.solana;
  return null;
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
  } catch (_) {
    // Fallback ke 6 desimal bila RPC gagal membaca supply
  }
  return 6;
}

async function connectWallet() {
  const provider = getSolanaProvider();
  if (!provider) {
    els.walletHint.textContent =
      "Provider wallet tidak terdeteksi. Buka URL GitHub Pages ini langsung lewat browser bawaan aplikasi Phantom.";
    return;
  }

  try {
    const resp = await provider.connect();
    const pubkey = resp?.publicKey?.toString() || provider.publicKey?.toString();
    connectedPubkey = pubkey || null;

    if (!connectedPubkey) {
      els.walletHint.textContent = "Wallet terhubung tetapi public key tidak terbaca.";
      return;
    }

    els.walletAddress.textContent = `${connectedPubkey.slice(0, 6)}...${connectedPubkey.slice(-6)}`;
    els.walletHint.textContent = isRealMode
      ? "Wallet Phantom terhubung • MODE REAL AKTIF (transaksi akan meminta tanda tangan)."
      : "Wallet Phantom terhubung • MODE SIMULASI (belum mengirim transaksi asli).";

    try {
      const balRes = await rpcCall("getBalance", [connectedPubkey]);
      const solBal = (balRes?.value || 0) / 1e9;
      els.statusMessage.textContent = `Terhubung ke Alchemy RPC • Saldo Wallet: ${solBal.toFixed(4)} SOL`;
    } catch (_) {
      // Abaikan jika gagal cek saldo awal
    }
  } catch (err) {
    els.walletHint.textContent = `Koneksi dibatalkan atau gagal: ${err?.message || "unknown error"}`;
  }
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
  } catch (_) {
    // Fallback simulasi lokal bila jaringan/API gagal
  }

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
    bestRouteName: marketData.live ? `${marketData.sourceLabel} (Quote+Sim)` : "Pool A (Simulasi)",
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

  if (els.simSellBtn) {
    els.simSellBtn.textContent = isRealMode
      ? "SELL TOKEN KE SOL (MODE REAL)"
      : "SELL TOKEN KE SOL (MODE SIMULASI)";
  }

  if (res.isReady) {
    els.signalBadge.textContent = "COCOK • SIAP SELL";
    els.signalBadge.className = "badge badge-ready";
    els.simSellBtn.disabled = false;
    els.statusMessage.textContent = isRealMode
      ? "Sinyal terpenuhi. Klik SELL (MODE REAL) untuk membuat & menandatangani transaksi di Phantom."
      : "Net profit arbitrase melewati target minimum. Klik SELL (MODE SIMULASI) untuk mencatat uji coba.";
  } else {
    els.signalBadge.textContent = "BELUM COCOK";
    els.signalBadge.className = "badge badge-skip";
    els.simSellBtn.disabled = true;
    els.statusMessage.textContent =
      "Net profit arbitrase masih di bawah target minimum atau termakan biaya transaksi.";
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

async function executeRealSwapWithPhantom() {
  const provider = getSolanaProvider();
  if (!provider || !connectedPubkey) {
    els.statusMessage.textContent = "Hubungkan wallet Phantom terlebih dahulu sebelum SELL di Mode Real.";
    return;
  }
  if (!lastQuoteData) {
    els.statusMessage.textContent = "Belum ada quote Jupiter valid. Lakukan Scan terlebih dahulu.";
    return;
  }

  const priorityFeeSol = Math.max(0, parseNum(els.priorityFeeSol, 0.0005));
  const priorityUnitPriceMicroLamports = Math.max(
    1000,
    Math.round((priorityFeeSol * 1e9 * 1e6) / 200000)
  );

  els.statusMessage.textContent = "Membuat transaksi swap via Jupiter & meminta tanda tangan Phantom...";

  const swapRes = await fetch("https://lite-api.jup.ag/swap/v1/swap", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      quoteResponse: lastQuoteData,
      userPublicKey: connectedPubkey,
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
    throw new Error(`Gagal membuat swap tx (HTTP ${swapRes.status})`);
  }

  const swapJson = await swapRes.json();
  if (!swapJson.swapTransaction) {
    throw new Error("Respons swapTransaction kosong dari Jupiter.");
  }

  const txBytes = base64ToUint8Array(swapJson.swapTransaction);
  const signedTx = await provider.signTransaction({
    serialize: () => txBytes,
  });

  const signedBytes = signedTx.serialize ? signedTx.serialize() : txBytes;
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

  if (!isRealMode) {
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
      Wallet: ${connectedPubkey ? "Terhubung" : "Simulasi tanpa wallet"} (Tidak ada transaksi on-chain)
    `;

    els.simLogList.prepend(li);
    els.statusMessage.textContent = "Simulasi SELL tercatat di log. Tidak ada dana SOL asli yang terkirim.";
    return;
  }

  try {
    els.simSellBtn.disabled = true;
    const txSig = await executeRealSwapWithPhantom();
    const emptyEl = els.simLogList.querySelector(".log-empty");
    if (emptyEl) emptyEl.remove();

    const now = new Date().toLocaleTimeString("id-ID");
    const shortSig = `${txSig.slice(0, 6)}...${txSig.slice(-6)}`;
    const li = document.createElement("li");
    li.className = "log-item";
    li.innerHTML = `
      <strong>[${now}] REAL SELL → SOL (TERKIRIM)</strong><br/>
      Tx Hash: <code>${shortSig}</code><br/>
      Est. Best Route: <b>${lastSimResult.bestSol.toFixed(6)} SOL</b>
    `;
    els.simLogList.prepend(li);
    els.statusMessage.textContent = `Transaksi terkirim lewat Alchemy RPC! Sig: ${txSig}`;
  } catch (err) {
    els.statusMessage.textContent = `Gagal eksekusi real: ${err?.message || "unknown error"}`;
  } finally {
    if (lastSimResult?.isReady) els.simSellBtn.disabled = false;
  }
}

els.connectWalletBtn.addEventListener("click", connectWallet);
els.scanOnceBtn.addEventListener("click", runScan);
els.toggleScanBtn.addEventListener("click", toggleAutoScan);
els.simSellBtn.addEventListener("click", handleSellClick);
