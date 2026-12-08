const SOL_MINT = "So11111111111111111111111111111111111111112";
const TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const ALCHEMY_RPC_URL = "https://solana-mainnet.g.alchemy.com/v2/alch_qfIjYC1reggo2pAnbWRtt";
const AUTO_CHECK_MS = 2000;

const STORAGE_KEYS = {
  buy: "sth_buy_setting_v1",
  sell: "sth_sell_setting_v1",
  active: "sth_active_tokens_v1",
  history: "sth_history_v1",
};

const defaultBuySetting = {
  amountSol: 0.01,
  slippageBps: 1000,
  prioritySol: 0.0005,
};

const defaultSellSetting = {
  portionPct: 100,
  tpPct: 50,
  slPct: 20,
  slippageBps: 1000,
};

const els = {
  topSolBalance: document.getElementById("topSolBalance"),
  topWalletBtn: document.getElementById("topWalletBtn"),
  quickMintInput: document.getElementById("quickMintInput"),
  infoTokenBtn: document.getElementById("infoTokenBtn"),
  tokenInfoBox: document.getElementById("tokenInfoBox"),
  quickBuyBtn: document.getElementById("quickBuyBtn"),
  menuActiveTitle: document.getElementById("menuActiveTitle"),
  menuActiveDesc: document.getElementById("menuActiveDesc"),
  menuHistoryDesc: document.getElementById("menuHistoryDesc"),
  accStatusText: document.getElementById("accStatusText"),
  accPubkeyText: document.getElementById("accPubkeyText"),
  accSolText: document.getElementById("accSolText"),
  connectProviderBtn: document.getElementById("connectProviderBtn"),
  refreshBalanceBtn: document.getElementById("refreshBalanceBtn"),
  burnerKeyInput: document.getElementById("burnerKeyInput"),
  loadBurnerBtn: document.getElementById("loadBurnerBtn"),
  reclaimRentBtn: document.getElementById("reclaimRentBtn"),
  buyAmountSol: document.getElementById("buyAmountSol"),
  buySlippageBps: document.getElementById("buySlippageBps"),
  buyPrioritySol: document.getElementById("buyPrioritySol"),
  saveBuySettingBtn: document.getElementById("saveBuySettingBtn"),
  sellPortionPct: document.getElementById("sellPortionPct"),
  takeProfitPct: document.getElementById("takeProfitPct"),
  stopLossPct: document.getElementById("stopLossPct"),
  sellSlippageBps: document.getElementById("sellSlippageBps"),
  saveSellSettingBtn: document.getElementById("saveSellSettingBtn"),
  sellAllBtn: document.getElementById("sellAllBtn"),
  refreshActiveBtn: document.getElementById("refreshActiveBtn"),
  activeTokensContainer: document.getElementById("activeTokensContainer"),
  clearHistoryBtn: document.getElementById("clearHistoryBtn"),
  historyContainer: document.getElementById("historyContainer"),
  statusBanner: document.getElementById("statusBanner"),
};

let walletProvider = null;
let connectedPubkey = null;
let burnerKeypair = null;
let autoCheckTimer = null;
let isCheckingActive = false;
let currentViewId = "view-home";
const decimalsCache = new Map();

function loadObjStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : { ...fallback };
  } catch (_) {
    return { ...fallback };
  }
}

function loadArrStorage(key) {
  try {
    const raw = localStorage.getItem(key);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch (_) {
    return [];
  }
}

let buySetting = loadObjStorage(STORAGE_KEYS.buy, defaultBuySetting);
let sellSetting = loadObjStorage(STORAGE_KEYS.sell, defaultSellSetting);
let activeTokens = loadArrStorage(STORAGE_KEYS.active);
let soldHistory = loadArrStorage(STORAGE_KEYS.history);

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEYS.buy, JSON.stringify(buySetting));
    localStorage.setItem(STORAGE_KEYS.sell, JSON.stringify(sellSetting));
    localStorage.setItem(STORAGE_KEYS.active, JSON.stringify(activeTokens));
    localStorage.setItem(STORAGE_KEYS.history, JSON.stringify(soldHistory));
  } catch (_) {}
}

function setStatus(msg) {
  if (els.statusBanner) els.statusBanner.textContent = msg;
}

function parseNum(val, fallback = 0) {
  const n = parseFloat(String(val ?? "").replace(",", ".").trim());
  return Number.isFinite(n) ? n : fallback;
}

function shortAddr(addr) {
  if (!addr || addr.length < 10) return addr || "-";
  return `${addr.slice(0, 4)}...${addr.slice(-4)}`;
}

function stopAutoCheck() {
  if (autoCheckTimer) {
    clearInterval(autoCheckTimer);
    autoCheckTimer = null;
  }
}

function startAutoCheckIfEligible() {
  stopAutoCheck();
  if (document.hidden) return;
  if (!activeTokens.length) return;

  autoCheckTimer = setInterval(() => {
    if (!document.hidden && activeTokens.length) {
      runActivePriceCheck(true);
    }
  }, AUTO_CHECK_MS);
}

function switchView(targetId) {
  if (!targetId) return;
  currentViewId = targetId;
  document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
  const target = document.getElementById(targetId);
  if (target) target.classList.add("active");

  if (targetId === "view-active") {
    renderActiveTokens();
    runActivePriceCheck(false);
  } else if (targetId === "view-history") {
    renderHistory();
  } else if (targetId === "view-account") {
    refreshSolBalance();
  }
  startAutoCheckIfEligible();
}

function getActivePublicKeyStr() {
  if (burnerKeypair) return burnerKeypair.publicKey.toBase58();
  return connectedPubkey;
}

function getProvider() {
  if (window.phantom?.solana?.isPhantom) return window.phantom.solana;
  if (window.solflare?.isSolflare) return window.solflare;
  if (window.solana) return window.solana;
  return null;
}

async function rpcCall(method, params = []) {
  const res = await fetch(ALCHEMY_RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params }),
  });
  if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
  const data = await res.json();
  if (data.error) throw new Error(data.error.message || "RPC error");
  return data.result;
}

const BASE58_CHARS = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function decodeBase58(str) {
  const bytes = [0];
  for (let i = 0; i < str.length; i++) {
    const idx = BASE58_CHARS.indexOf(str[i]);
    if (idx === -1) throw new Error("Karakter Base58 tidak valid");
    let carry = idx;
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
  for (let i = 0; i < str.length && str[i] === "1"; i++) bytes.push(0);
  return new Uint8Array(bytes.reverse());
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
      }
    async function connectWalletProvider() {
  const prov = getProvider();
  if (!prov) {
    setStatus("Provider wallet tidak terdeteksi. Muat burner key di menu 1 atau buka di browser wallet.");
    return;
  }
  try {
    const resp = await prov.connect();
    walletProvider = prov;
    burnerKeypair = null;
    connectedPubkey = resp?.publicKey?.toString() || prov.publicKey?.toString() || null;
    updateAccountUI();
    await refreshSolBalance();
    setStatus(`Wallet terhubung: ${shortAddr(connectedPubkey)}`);
  } catch (err) {
    setStatus(`Gagal konek wallet: ${err?.message || "dibatalkan"}`);
  }
}

async function loadBurnerKey() {
  try {
    if (!window.solanaWeb3) throw new Error("Library solanaWeb3 belum termuat");
    const raw = (els.burnerKeyInput?.value || "").trim();
    if (!raw) throw new Error("Tempel private key burner terlebih dahulu");

    const secretBytes = raw.startsWith("[") ? new Uint8Array(JSON.parse(raw)) : decodeBase58(raw);
    burnerKeypair = window.solanaWeb3.Keypair.fromSecretKey(secretBytes);
    connectedPubkey = burnerKeypair.publicKey.toBase58();
    if (els.burnerKeyInput) els.burnerKeyInput.value = "";
    updateAccountUI();
    await refreshSolBalance();
    setStatus(`Burner aktif di RAM (${shortAddr(connectedPubkey)}) • 1-Click siap.`);
  } catch (err) {
    setStatus(`Gagal memuat burner: ${err?.message || "format salah"}`);
  }
}

function updateAccountUI() {
  const pub = getActivePublicKeyStr();
  if (!pub) {
    if (els.topWalletBtn) els.topWalletBtn.textContent = "Belum Konek";
    if (els.accStatusText) els.accStatusText.textContent = "Belum Konek";
    if (els.accPubkeyText) els.accPubkeyText.textContent = "-";
    return;
  }
  const modeLabel = burnerKeypair ? "Burner (1-Click)" : "Wallet Eksternal";
  if (els.topWalletBtn) els.topWalletBtn.textContent = shortAddr(pub);
  if (els.accStatusText) els.accStatusText.textContent = `Terhubung (${modeLabel})`;
  if (els.accPubkeyText) els.accPubkeyText.textContent = pub;
}

async function refreshSolBalance() {
  const pub = getActivePublicKeyStr();
  if (!pub) {
    if (els.topSolBalance) els.topSolBalance.textContent = "Saldo: 0.0000 SOL";
    if (els.accSolText) els.accSolText.textContent = "0.000000 SOL";
    return;
  }
  try {
    const res = await rpcCall("getBalance", [pub]);
    const sol = (res?.value || 0) / 1e9;
    if (els.topSolBalance) els.topSolBalance.textContent = `Saldo: ${sol.toFixed(4)} SOL`;
    if (els.accSolText) els.accSolText.textContent = `${sol.toFixed(6)} SOL`;
  } catch (_) {
    setStatus("Gagal membaca saldo SOL dari RPC.");
  }
}

async function getDecimals(mint) {
  if (mint === SOL_MINT) return 9;
  if (decimalsCache.has(mint)) return decimalsCache.get(mint);
  try {
    const info = await rpcCall("getTokenSupply", [mint]);
    const d = info?.value?.decimals;
    if (typeof d === "number") {
      decimalsCache.set(mint, d);
      return d;
    }
  } catch (_) {}
  return 6;
}

async function fetchJupQuote(inputMint, outputMint, rawAmount, slippageBps) {
  const url = `https://lite-api.jup.ag/swap/v1/quote?inputMint=${encodeURIComponent(
    inputMint
  )}&outputMint=${encodeURIComponent(outputMint)}&amount=${rawAmount}&slippageBps=${slippageBps}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Quote HTTP ${res.status}`);
  return await res.json();
}

async function signAndSendSwap(quoteResponse, priorityFeeSol) {
  const pub = getActivePublicKeyStr();
  if (!pub) throw new Error("Muat burner key di menu 1 terlebih dahulu.");

  const swapRes = await fetch("https://lite-api.jup.ag/swap/v1/swap", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      quoteResponse,
      userPublicKey: pub,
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

  if (!swapRes.ok) throw new Error(`Swap API HTTP ${swapRes.status}`);
  const swapJson = await swapRes.json();
  if (!swapJson.swapTransaction) throw new Error("swapTransaction kosong");

  const txBytes = b64ToBytes(swapJson.swapTransaction);
  const vtx = window.solanaWeb3.VersionedTransaction.deserialize(txBytes);

  if (burnerKeypair) {
    vtx.sign([burnerKeypair]);
    return await rpcCall("sendTransaction", [
      bytesToB64(vtx.serialize()),
      { encoding: "base64", skipPreflight: false, maxRetries: 3 },
    ]);
  }

  const prov = walletProvider || getProvider();
  if (!prov?.signAndSendTransaction) {
    throw new Error("Burner belum dimuat & wallet eksternal tidak tersedia.");
  }
  const sent = await prov.signAndSendTransaction(vtx);
  return typeof sent === "string" ? sent : sent?.signature;
}

async function handleInfoToken() {
  const mint = (els.quickMintInput?.value || "").trim();
  if (!mint) {
    setStatus("Masukkan Token Mint Address terlebih dahulu.");
    return;
  }

  if (els.tokenInfoBox) els.tokenInfoBox.textContent = "Mengecek informasi token & quote...";
  setStatus("Mengecek info token...");
  try {
    const decimals = await getDecimals(mint);
    const lamportsIn = Math.max(1000, Math.round(buySetting.amountSol * 1e9));
    const q = await fetchJupQuote(SOL_MINT, mint, lamportsIn, buySetting.slippageBps);
    const estTokens = Number(q.outAmount || 0) / Math.pow(10, decimals);
    const routeLabel = q.routePlan?.[0]?.swapInfo?.label || "Route";

    if (els.tokenInfoBox) {
      els.tokenInfoBox.innerHTML = `
        <strong>Mint:</strong> <code>${shortAddr(mint)}</code> (${decimals} desimal)<br/>
        <strong>Rute:</strong> ${routeLabel}<br/>
        <strong>Est. Beli (${buySetting.amountSol} SOL):</strong> ~${estTokens.toLocaleString("en-US", {
          maximumFractionDigits: 4,
        })} token
      `;
    }
    setStatus(`Info token ditemukan via ${routeLabel}.`);
  } catch (err) {
    if (els.tokenInfoBox) {
      els.tokenInfoBox.innerHTML = `
        <strong>Mint:</strong> <code>${shortAddr(mint)}</code><br/>
        Quote belum tersedia di Jupiter (cek apakah token sudah bermigrasi ke PumpSwap/DEX atau masih di bonding curve).
      `;
    }
    setStatus(`Info token: ${err?.message || "quote belum tersedia"}`);
  }
}

async function handleQuickBuy() {
  const mint = (els.quickMintInput?.value || "").trim();
  if (!mint) {
    setStatus("Isi Token Mint Address sebelum Buy.");
    return;
  }
  try {
    if (els.quickBuyBtn) els.quickBuyBtn.disabled = true;
    setStatus("Memproses BUY token...");

    const decimals = await getDecimals(mint);
    const lamportsIn = Math.max(1000, Math.round(buySetting.amountSol * 1e9));
    const quote = await fetchJupQuote(SOL_MINT, mint, lamportsIn, buySetting.slippageBps);
    const sig = await signAndSendSwap(quote, buySetting.prioritySol);

    const boughtTokens = Number(quote.outAmount || 0) / Math.pow(10, decimals);
    activeTokens.unshift({
      id: `${mint}_${Date.now()}`,
      mint,
      decimals,
      amountTokens: boughtTokens,
      entrySol: buySetting.amountSol,
      currentValueSol: buySetting.amountSol,
      entryTime: new Date().toLocaleTimeString("id-ID"),
      txSig: sig,
    });
    saveState();
    renderMenuCounts();
    startAutoCheckIfEligible();
    await refreshSolBalance();
    setStatus(`BUY sukses! Tx: ${shortAddr(sig)}`);
  } catch (err) {
    setStatus(`Gagal BUY: ${err?.message || "error"}`);
  } finally {
    if (els.quickBuyBtn) els.quickBuyBtn.disabled = false;
  }
}

async function executeSellPosition(pos, reason = "Manual") {
  const portion = Math.max(1, Math.min(100, sellSetting.portionPct)) / 100;
  const sellQty = pos.amountTokens * portion;
  const rawSell = Math.max(1, Math.floor(sellQty * Math.pow(10, pos.decimals)));

  const quote = await fetchJupQuote(pos.mint, SOL_MINT, rawSell, sellSetting.slippageBps);
  const sig = await signAndSendSwap(quote, buySetting.prioritySol);
  const receivedSol = Number(quote.outAmount || 0) / 1e9;

  soldHistory.unshift({
    mint: pos.mint,
    reason,
    soldTokens: sellQty,
    receivedSol,
    entrySol: pos.entrySol * portion,
    time: new Date().toLocaleTimeString("id-ID"),
    txSig: sig,
  });

  if (portion >= 0.999) {
    activeTokens = activeTokens.filter((item) => item.id !== pos.id);
  } else {
    pos.amountTokens -= sellQty;
    pos.entrySol -= pos.entrySol * portion;
  }

  saveState();
  renderMenuCounts();
  if (currentViewId === "view-active") renderActiveTokens();
  if (currentViewId === "view-history") renderHistory();
  startAutoCheckIfEligible();
  await refreshSolBalance();
  return { sig, receivedSol };
}

async function handleSellAll() {
  if (!activeTokens.length) {
    setStatus("Tidak ada token aktif untuk dijual.");
    return;
  }
  try {
    if (els.sellAllBtn) els.sellAllBtn.disabled = true;
    for (const pos of [...activeTokens]) {
      await executeSellPosition(pos, "Jual Semua");
    }
    setStatus("Semua token aktif berhasil diproses jual.");
  } catch (err) {
    setStatus(`Gagal Jual Semua: ${err?.message || "error"}`);
  } finally {
    if (els.sellAllBtn) els.sellAllBtn.disabled = false;
  }
}

async function runActivePriceCheck(isAuto = false) {
  if (isCheckingActive) return;
  if (!activeTokens.length) {
    if (currentViewId === "view-active") renderActiveTokens();
    if (!isAuto) setStatus("Belum ada token aktif.");
    return;
  }

  isCheckingActive = true;
  if (!isAuto) setStatus("Mengecek harga terbaru & kondisi TP/SL...");

  let triggeredReason = null;
  for (const pos of [...activeTokens]) {
    try {
      const rawAmt = Math.max(1, Math.floor(pos.amountTokens * Math.pow(10, pos.decimals)));
      const q = await fetchJupQuote(pos.mint, SOL_MINT, rawAmt, sellSetting.slippageBps);
      const estSol = Number(q.outAmount || 0) / 1e9;
      pos.currentValueSol = estSol;

      const pnlPct = pos.entrySol > 0 ? ((estSol - pos.entrySol) / pos.entrySol) * 100 : 0;
      if (pnlPct >= sellSetting.tpPct) {
        await executeSellPosition(pos, "TP");
        triggeredReason = "TP";
      } else if (pnlPct <= -Math.abs(sellSetting.slPct)) {
        await executeSellPosition(pos, "SL");
        triggeredReason = "SL";
      }
    } catch (_) {}
  }

  saveState();
  renderMenuCounts();
  if (currentViewId === "view-active") renderActiveTokens();
  startAutoCheckIfEligible();
  isCheckingActive = false;

  if (triggeredReason) {
    setStatus(`Auto-Sell ${triggeredReason} tereksekusi!`);
  } else if (!isAuto) {
    setStatus("Cek harga Token Aktif selesai.");
  }
}

async function handleRefreshActive() {
  await runActivePriceCheck(false);
}

async function handleReclaimRent() {
  const pubStr = getActivePublicKeyStr();
  if (!pubStr) {
    setStatus("Muat burner key di menu 1 dulu untuk Reclaim.");
    return;
  }
  if (!window.solanaWeb3) {
    setStatus("Library solanaWeb3 belum tersedia.");
    return;
  }
  try {
    setStatus("Mencari akun token kosong (saldo 0)...");
    const accRes = await rpcCall("getTokenAccountsByOwner", [
      pubStr,
      { programId: TOKEN_PROGRAM_ID },
      { encoding: "jsonParsed" },
    ]);

    const emptyAccounts = (accRes?.value || []).filter((item) => {
      const uiAmt = item?.account?.data?.parsed?.info?.tokenAmount?.uiAmount || 0;
      return uiAmt === 0 && item?.pubkey;
    });

    if (!emptyAccounts.length) {
      setStatus("Tidak ditemukan akun token bersaldo 0 untuk di-reclaim.");
      return;
    }

    const { PublicKey, Transaction, TransactionInstruction } = window.solanaWeb3;
    const ownerPk = new PublicKey(pubStr);
    const tokenProgPk = new PublicKey(TOKEN_PROGRAM_ID);
    const tx = new Transaction();

    for (const acc of emptyAccounts.slice(0, 8)) {
      const accPk = new PublicKey(acc.pubkey);
      tx.add(
        new TransactionInstruction({
          programId: tokenProgPk,
          keys: [
            { pubkey: accPk, isSigner: false, isWritable: true },
            { pubkey: ownerPk, isSigner: false, isWritable: true },
            { pubkey: ownerPk, isSigner: true, isWritable: false },
          ],
          data: new Uint8Array([9]),
        })
      );
    }

    const latest = await rpcCall("getLatestBlockhash", [{ commitment: "finalized" }]);
    tx.recentBlockhash = latest.value.blockhash;
    tx.feePayer = ownerPk;

    let sig;
    if (burnerKeypair) {
      tx.sign(burnerKeypair);
      sig = await rpcCall("sendTransaction", [
        bytesToB64(tx.serialize()),
        { encoding: "base64", skipPreflight: false, maxRetries: 3 },
      ]);
    } else {
      const prov = walletProvider || getProvider();
      const sent = await prov.signAndSendTransaction(tx);
      sig = typeof sent === "string" ? sent : sent?.signature;
    }

    await refreshSolBalance();
    setStatus(`Reclaim ${emptyAccounts.length} akun kosong terkirim! Tx: ${shortAddr(sig)}`);
  } catch (err) {
    setStatus(`Gagal Reclaim: ${err?.message || "error"}`);
  }
}

function renderActiveTokens() {
  if (!els.activeTokensContainer) return;
  if (!activeTokens.length) {
    els.activeTokensContainer.innerHTML =
      '<p class="empty-msg">Belum ada token aktif. Silakan Buy dari Halaman Utama.</p>';
    return;
  }

  els.activeTokensContainer.innerHTML = "";
  for (const pos of activeTokens) {
    const pnlSol = pos.currentValueSol - pos.entrySol;
    const pnlPct = pos.entrySol > 0 ? (pnlSol / pos.entrySol) * 100 : 0;
    const pnlClass = pnlSol >= 0 ? "pnl-pos" : "pnl-neg";

    const div = document.createElement("div");
    div.className = "pos-card";
    div.innerHTML = `
      <div class="pos-top">
        <strong>${shortAddr(pos.mint)}</strong>
        <span class="${pnlClass}">${pnlSol >= 0 ? "+" : ""}${pnlSol.toFixed(4)} SOL (${
          pnlPct >= 0 ? "+" : ""
        }${pnlPct.toFixed(1)}%)</span>
      </div>
      <div class="small-note">Qty: ~${pos.amountTokens.toFixed(2)} • Modal: ${pos.entrySol.toFixed(
        4
      )} SOL • Est: ${pos.currentValueSol.toFixed(4)} SOL</div>
      <div class="btn-row" style="margin-top: 6px;">
        <button type="button" class="btn-danger sell-one-btn" data-id="${pos.id}">Sell Manual</button>
        <button type="button" class="btn-ghost copy-mint-btn" data-mint="${pos.mint}">Salin Mint</button>
      </div>
    `;
    els.activeTokensContainer.appendChild(div);
  }

  els.activeTokensContainer.querySelectorAll(".sell-one-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const pos = activeTokens.find((x) => x.id === btn.dataset.id);
      if (!pos) return;
      try {
        btn.disabled = true;
        const out = await executeSellPosition(pos, "Manual");
        setStatus(`Sell Manual sukses (+${out.receivedSol.toFixed(4)} SOL) • Tx: ${shortAddr(out.sig)}`);
      } catch (err) {
        setStatus(`Gagal Sell Manual: ${err?.message || "error"}`);
        btn.disabled = false;
      }
    });
  });

  els.activeTokensContainer.querySelectorAll(".copy-mint-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      navigator.clipboard?.writeText(btn.dataset.mint || "");
      setStatus("Mint address disalin.");
    });
  });
}

function renderHistory() {
  if (!els.historyContainer) return;
  if (!soldHistory.length) {
    els.historyContainer.innerHTML =
      '<p class="empty-msg">Belum ada riwayat token yang terjual.</p>';
    return;
  }

  els.historyContainer.innerHTML = "";
  for (const item of soldHistory) {
    const diff = item.receivedSol - item.entrySol;
    const cls = diff >= 0 ? "pnl-pos" : "pnl-neg";
    const div = document.createElement("div");
    div.className = "pos-card";
    div.innerHTML = `
      <div class="pos-top">
        <strong>${shortAddr(item.mint)} [${item.reason}]</strong>
        <span class="${cls}">${diff >= 0 ? "+" : ""}${diff.toFixed(4)} SOL</span>
      </div>
      <div class="small-note">Terima: ${item.receivedSol.toFixed(4)} SOL • Jam: ${item.time}</div>
    `;
    els.historyContainer.appendChild(div);
  }
}

function renderMenuCounts() {
  if (els.menuActiveDesc) els.menuActiveDesc.textContent = `${activeTokens.length} token sedang dipegang`;
  if (els.menuHistoryDesc) els.menuHistoryDesc.textContent = `${soldHistory.length} riwayat penjualan`;
}

function hydrateInputs() {
  if (els.buyAmountSol) els.buyAmountSol.value = buySetting.amountSol;
  if (els.buySlippageBps) els.buySlippageBps.value = buySetting.slippageBps;
  if (els.buyPrioritySol) els.buyPrioritySol.value = buySetting.prioritySol;

  if (els.sellPortionPct) els.sellPortionPct.value = sellSetting.portionPct;
  if (els.takeProfitPct) els.takeProfitPct.value = sellSetting.tpPct;
  if (els.stopLossPct) els.stopLossPct.value = sellSetting.slPct;
  if (els.sellSlippageBps) els.sellSlippageBps.value = sellSetting.slippageBps;
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    stopAutoCheck();
  } else {
    startAutoCheckIfEligible();
  }
});

document.querySelectorAll("[data-target]").forEach((el) => {
  el.addEventListener("click", () => switchView(el.dataset.target));
});

els.topWalletBtn?.addEventListener("click", () => switchView("view-account"));
els.connectProviderBtn?.addEventListener("click", connectWalletProvider);
els.refreshBalanceBtn?.addEventListener("click", refreshSolBalance);
els.loadBurnerBtn?.addEventListener("click", loadBurnerKey);
els.reclaimRentBtn?.addEventListener("click", handleReclaimRent);
els.infoTokenBtn?.addEventListener("click", handleInfoToken);
els.quickBuyBtn?.addEventListener("click", handleQuickBuy);

els.saveBuySettingBtn?.addEventListener("click", () => {
  buySetting = {
    amountSol: Math.max(0.0001, parseNum(els.buyAmountSol?.value, 0.01)),
    slippageBps: Math.max(10, Math.min(10000, Math.round(parseNum(els.buySlippageBps?.value, 1000)))),
    prioritySol: Math.max(0, parseNum(els.buyPrioritySol?.value, 0.0005)),
  };
  saveState();
  setStatus("Buy Setting tersimpan.");
});

els.saveSellSettingBtn?.addEventListener("click", () => {
  sellSetting = {
    portionPct: Math.max(1, Math.min(100, parseNum(els.sellPortionPct?.value, 100))),
    tpPct: Math.max(1, parseNum(els.takeProfitPct?.value, 50)),
    slPct: Math.max(1, parseNum(els.stopLossPct?.value, 20)),
    slippageBps: Math.max(10, Math.min(10000, Math.round(parseNum(els.sellSlippageBps?.value, 1000)))),
  };
  saveState();
  setStatus("Sell Setting tersimpan.");
});

els.sellAllBtn?.addEventListener("click", handleSellAll);
els.refreshActiveBtn?.addEventListener("click", handleRefreshActive);
els.clearHistoryBtn?.addEventListener("click", () => {
  soldHistory = [];
  saveState();
  renderHistory();
  renderMenuCounts();
  setStatus("Riwayat terjual dihapus.");
});

hydrateInputs();
renderMenuCounts();
updateAccountUI();
startAutoCheckIfEligible();
setStatus("Siap. Buka menu 1 untuk muat burner key (1-Click tanpa pop-up).");
