const SOL_MINT = "So11111111111111111111111111111111111111112";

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
let connectedPubkey = null;

function getSolanaProvider() {
  if (window.phantom?.solana?.isPhantom) return window.phantom.solana;
  if (window.solflare?.isSolflare) return window.solflare;
  if (window.solana) return window.solana;
  return null;
}

async function connectWallet() {
  const provider = getSolanaProvider();
  if (!provider) {
    els.walletHint.textContent =
      "Provider wallet tidak terdeteksi di browser ini. Buka lewat browser bawaan aplikasi Phantom / Solflare untuk menghubungkan wallet.";
    return;
  }

  try {
    const resp = await provider.connect();
    const pubkey = resp?.publicKey?.toString() || provider.publicKey?.toString();
    connectedPubkey = pubkey || "Terhubung";
    els.walletAddress.textContent =
      connectedPubkey.length > 14
        ? `${connectedPubkey.slice(0, 6)}...${connectedPubkey.slice(-6)}`
        : connectedPubkey;
    els.walletHint.textContent = "Wallet siap untuk mode simulasi (belum mengirim transaksi asli).";
  } catch (err) {
    els.walletHint.textContent = `Koneksi dibatalkan atau gagal: ${err?.message || "unknown error"}`;
  }
}

// Mengambil quote pasar jika tersedia, lalu membentuk pembanding rute simulasi
async function fetchMarketQuoteSol(mint, amountTokens) {
  const rawAmount = Math.max(1, Math.floor(amountTokens * 1e6));
  const url = `https://lite-api.jup.ag/swap/v1/quote?inputMint=${encodeURIComponent(
    mint
  )}&outputMint=${SOL_MINT}&amount=${rawAmount}&slippageBps=100`;

  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const outSol = Number(data.outAmount || 0) / 1e9;
    const label = data.routePlan?.[0]?.swapInfo?.label || "Jupiter Route";
    if (outSol > 0) {
      return { baseSol: outSol, sourceLabel: label, live: true };
    }
  } catch (_) {
    // Fallback simulasi lokal bila jaringan/API diblokir atau mint belum terindeks
  }

  const costBasis = Math.max(0.0001, Number(els.costBasisSol.value) || 0.1);
  const jitter = (Math.random() - 0.45) * 0.025;
  return {
    baseSol: Math.max(0.0001, costBasis * (1 + jitter)),
    sourceLabel: "Simulasi Pool Lokal",
    live: false,
  };
}

function calculateArbitrageSim(marketData) {
  const costBasis = Math.max(0.0001, Number(els.costBasisSol.value) || 0.1);
  const slippagePct = Math.max(0, Number(els.slippagePct.value) || 0);
  const priorityFeeSol = Math.max(0, Number(els.priorityFeeSol.value) || 0);
  const dexFeePct = Math.max(0, Number(els.dexFeePct.value) || 0);
  const minProfitSol = Number(els.minProfitSol.value) || 0;

  // Simulasi variasi selisih antar rute untuk memantau celah arbitrase
  const spreadFactorA = 1 + (Math.random() * 0.03 - 0.008);
  const spreadFactorB = 1 + (Math.random() * 0.02 - 0.012);

  const bestSol = Math.max(0, marketData.baseSol * spreadFactorA);
  const altSol = Math.max(0, marketData.baseSol * spreadFactorB);

  const spreadDiffSol = bestSol - altSol;
  const spreadDiffPct = altSol > 0 ? (spreadDiffSol / altSol) * 100 : 0;

  const estSlippageSol = bestSol * (slippagePct / 100);
  const estDexFeeSol = bestSol * (dexFeePct / 100);
  const totalFeeSol = estSlippageSol + estDexFeeSol + priorityFeeSol;

  const netProfitSol = bestSol - costBasis - totalFeeSol;
  const netProfitPct = costBasis > 0 ? (netProfitSol / costBasis) * 100 : 0;
  const isReady = netProfitSol >= minProfitSol;

  return {
    mint: els.mintInput.value.trim(),
    amount: Number(els.tokenAmount.value) || 0,
    costBasis,
    bestSol,
    altSol,
    bestRouteName: marketData.live ? `${marketData.sourceLabel} (Best)` : "DEX Pool A (Sim)",
    altRouteName: marketData.live ? "Secondary Route (Sim)" : "DEX Pool B (Sim)",
    spreadDiffSol,
    spreadDiffPct,
    totalFeeSol,
    netProfitSol,
    netProfitPct,
    isReady,
    live: marketData.live,
  };
}

function renderSimulation(res) {
  lastSimResult = res;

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

  if (res.isReady) {
    els.signalBadge.textContent = "COCOK • SIAP SELL";
    els.signalBadge.className = "badge badge-ready";
    els.simSellBtn.disabled = false;
    els.statusMessage.textContent = "Net profit melewati target minimum. Klik SELL (MODE SIMULASI) untuk mencatat eksekusi uji coba.";
  } else {
    els.signalBadge.textContent = "BELUM COCOK";
    els.signalBadge.className = "badge badge-skip";
    els.simSellBtn.disabled = true;
    els.statusMessage.textContent = "Net profit masih di bawah target minimum yang kamu atur.";
  }
}

async function runScan() {
  const mint = els.mintInput.value.trim();
  if (!mint) {
    els.statusMessage.textContent = "Isi dulu Token Mint Address sebelum melakukan scan.";
    return;
  }

  const amount = Math.max(0, Number(els.tokenAmount.value) || 0);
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

  const sec = Math.max(2, Number(els.scanIntervalSec.value) || 5);
  els.toggleScanBtn.textContent = "Stop Auto-Scan";
  runScan();
  scanTimer = setInterval(runScan, sec * 1000);
}

function simulateSellExecution() {
  if (!lastSimResult) return;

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
    Est. Terima: <b>${lastSimResult.bestSol.toFixed(6)} SOL</b> |
    Net: <b class="${lastSimResult.netProfitSol >= 0 ? "pos" : "neg"}">${
      lastSimResult.netProfitSol >= 0 ? "+" : ""
    }${lastSimResult.netProfitSol.toFixed(6)} SOL</b><br/>
    Wallet: ${connectedPubkey ? "Terhubung" : "Simulasi tanpa wallet"} (Tidak ada transaksi on-chain)
  `;

  els.simLogList.prepend(li);
  els.statusMessage.textContent = "Simulasi SELL tercatat di log. Tidak ada dana SOL asli yang terkirim.";
}

els.connectWalletBtn.addEventListener("click", connectWallet);
els.scanOnceBtn.addEventListener("click", runScan);
els.toggleScanBtn.addEventListener("click", toggleAutoScan);
els.simSellBtn.addEventListener("click", simulateSellExecution);
