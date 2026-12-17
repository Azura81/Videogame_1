/**
 * Spirit Delivery - AdManager
 * Google AdMob Integration for iOS Native & Interactive Simulated Fallback for Web/PWA
 */
class AdManager {
  constructor() {
    this.isNative = typeof window !== "undefined" && Boolean(window.Capacitor?.isNativePlatform?.());
    this.admob = null;
    this.isInitialized = false;

    // Official Google AdMob Publisher ID & Live Ad Units
    this.publisherId = "ca-app-pub-4915881301731685";
    this.adUnits = {
      ios: {
        banner: "ca-app-pub-4915881301731685/8889459283",
        rewarded: "ca-app-pub-4915881301731685/2652522912",
        interstitial: "ca-app-pub-4915881301731685/7800993537"
      },
      android: {
        banner: "ca-app-pub-4915881301731685/8889459283",
        rewarded: "ca-app-pub-4915881301731685/2652522912",
        interstitial: "ca-app-pub-4915881301731685/7800993537"
      }
    };

    this.completedLevelCount = 0;
    this.levelsSinceLastInterstitial = 0;
    this.hasShownFirstInterstitial = false;
    this.lastInterstitialTime = 0;
    this.minInterstitialIntervalMs = 180000; // 3 Minuten Mindestabstand
    this.isBannerVisible = false;
    this.canRequestAds = true;
    this.privacyOptionsRequired = false;
    this._initPromise = null;
  }

  async init() {
    if (this.isInitialized) return;
    if (this._initPromise) return this._initPromise;

    this._initPromise = (async () => {
      if (this.isNative && window.Capacitor?.Plugins?.AdMob) {
        this.admob = window.Capacitor.Plugins.AdMob;

        // 1. Google UMP Consent (GDPR / EEA / UK)
        try {
          if (typeof this.admob.requestConsentInfo === "function") {
            let consentInfo = await this.admob.requestConsentInfo({
              tagForUnderAgeOfConsent: false
            });

            if (
              consentInfo &&
              consentInfo.isConsentFormAvailable &&
              consentInfo.status === "REQUIRED" &&
              typeof this.admob.showConsentForm === "function"
            ) {
              const formResult = await this.admob.showConsentForm();
              if (formResult) {
                consentInfo = { ...consentInfo, ...formResult };
              }
            }

            if (consentInfo) {
              if (typeof consentInfo.canRequestAds === "boolean") {
                this.canRequestAds = consentInfo.canRequestAds;
              }
              this.privacyOptionsRequired =
                consentInfo.privacyOptionsRequirementStatus === "REQUIRED";
            }
          }
        } catch (err) {
          console.warn("[AdMob] UMP consent notice:", err);
        }

        // 2. Apple App Tracking Transparency (iOS 14+)
        try {
          if (typeof this.admob.trackingAuthorizationStatus === "function") {
            const tracking = await this.admob.trackingAuthorizationStatus();
            if (
              tracking &&
              tracking.status === "notDetermined" &&
              typeof this.admob.requestTrackingAuthorization === "function"
            ) {
              await this.admob.requestTrackingAuthorization();
            }
          }
        } catch (err) {
          console.warn("[AdMob] ATT authorization notice:", err);
        }

        // 3. Initialize Google Mobile Ads SDK (Production, Family-Safe General rating)
        try {
          await this.admob.initialize({
            initializeForTesting: false,
            maxAdContentRating: "General"
          });
          console.log("[AdMob] Native SDK initialized successfully.");
        } catch (err) {
          console.warn("[AdMob] Initialization notice:", err);
        }
      }

      this.isInitialized = true;
    })();

    return this._initPromise;
  }

  isPrivacyOptionsRequired() {
    return Boolean(this.isNative && this.privacyOptionsRequired);
  }

  async openPrivacyOptions() {
    await this.init();
    if (this.isNative && this.admob && typeof this.admob.showPrivacyOptionsForm === "function") {
      try {
        await this.admob.showPrivacyOptionsForm();
        if (typeof this.admob.requestConsentInfo === "function") {
          const updated = await this.admob.requestConsentInfo({ tagForUnderAgeOfConsent: false });
          if (updated) {
            if (typeof updated.canRequestAds === "boolean") {
              this.canRequestAds = updated.canRequestAds;
            }
            this.privacyOptionsRequired =
              updated.privacyOptionsRequirementStatus === "REQUIRED";
          }
        }
        return true;
      } catch (err) {
        console.warn("[AdMob] Privacy options form notice:", err);
      }
    }
    return false;
  }

  getSoundEngine() {
    if (typeof Sound !== "undefined" && Sound) return Sound;
    if (typeof window !== "undefined" && window.Sound) return window.Sound;
    return null;
  }

  /**
   * Temporarily suspends game audio & BGM while a full-screen ad is showing
   * without overwriting the player's saved localStorage audio preferences.
   */
  suspendGameAudioForAd() {
    const snd = this.getSoundEngine();
    if (!snd) {
      return null;
    }
    const snapshot = {
      wasMasterMuted: Boolean(snd.masterMuted),
      wasSfxMuted: Boolean(snd.sfxMuted),
      wasBgmPlaying: Boolean(snd.bgmPlaying),
      wasBgmEnabled: Boolean(snd.bgmEnabled)
    };

    try {
      if (snd.schedulerTimer) {
        clearInterval(snd.schedulerTimer);
        snd.schedulerTimer = null;
      }
      snd.bgmPlaying = false;
      if (snd.ctx) {
        const now = snd.ctx.currentTime;
        if (snd.bgmGain) {
          snd.bgmGain.gain.cancelScheduledValues(0);
          snd.bgmGain.gain.setValueAtTime(0, now);
        }
        if (snd.sfxGain) {
          snd.sfxGain.gain.cancelScheduledValues(0);
          snd.sfxGain.gain.setValueAtTime(0, now);
        }
      }
      if (typeof snd.killActiveBgmNodes === "function") {
        snd.killActiveBgmNodes();
      }
      if (snd.ctx && snd.ctx.state === "running" && typeof snd.ctx.suspend === "function") {
        snd.ctx.suspend().catch(() => {});
      }
    } catch (e) {
      console.warn("[AdMob] Suspend audio notice:", e);
    }

    return snapshot;
  }

  /**
   * Restores game audio & BGM state captured before an ad was displayed.
   */
  resumeGameAudioAfterAd(snapshot) {
    const snd = this.getSoundEngine();
    if (!snapshot || !snd) {
      return;
    }
    try {
      snd.masterMuted = snapshot.wasMasterMuted;
      snd.sfxMuted = snapshot.wasSfxMuted;
      snd.bgmEnabled = snapshot.wasBgmEnabled;

      if (snd.ctx && snd.ctx.state === "suspended" && typeof snd.ctx.resume === "function") {
        snd.ctx.resume().catch(() => {});
      }
      if (snd.ctx && snd.sfxGain) {
        const isMuted = typeof snd.isSfxMuted === "function" ? snd.isSfxMuted() : (snd.masterMuted || snd.sfxMuted);
        snd.sfxGain.gain.cancelScheduledValues(0);
        snd.sfxGain.gain.setValueAtTime(isMuted ? 0 : (snd.sfxVolume ?? 1.0), snd.ctx.currentTime);
      }

      if (snapshot.wasBgmPlaying && !snapshot.wasMasterMuted && typeof snd.startBgm === "function") {
        snd.startBgm();
      } else if (snd.ctx && snd.bgmGain) {
        snd.bgmGain.gain.cancelScheduledValues(0);
        snd.bgmGain.gain.setValueAtTime(0, snd.ctx.currentTime);
      }
    } catch (e) {
      console.warn("[AdMob] Resume audio notice:", e);
    }
  }

  /**
   * Show a Rewarded Video Ad.
   * On native platform: launches AdMob rewarded video (no simulated test fallback).
   * On web or test environment: displays interactive simulated video modal.
   * @param {Object} options - { title: string, rewardDescription: string }
   * @returns {Promise<{ rewarded: boolean, native?: boolean, reason?: string }>}
   */
  async showRewardedAd({ title = "Belohnungs-Video", rewardDescription = "Bonus freischalten" } = {}) {
    await this.init();

    // 1. Native AdMob (iOS / Android) — never fall back to simulated test modal
    if (this.isNative) {
      if (!this.admob || !this.canRequestAds) {
        return { rewarded: false, native: true, reason: "unavailable" };
      }
      let audioSnapshot = null;
      try {
        const adId = this.adUnits.ios.rewarded;
        const isTestUnit = adId.includes("3940256099942544");
        await this.admob.prepareRewardVideoAd({ adId, isTesting: isTestUnit });
        audioSnapshot = this.suspendGameAudioForAd();
        const rewardItem = await this.admob.showRewardVideoAd();
        if (rewardItem) {
          this.levelsSinceLastInterstitial = 0;
          this.lastInterstitialTime = Date.now();
          return { rewarded: true, native: true };
        }
        return { rewarded: false, native: true, reason: "dismissed" };
      } catch (e) {
        console.warn("[AdMob] Native rewarded ad unavailable or closed:", e);
        return { rewarded: false, native: true, reason: "unavailable" };
      } finally {
        if (audioSnapshot) {
          this.resumeGameAudioAfterAd(audioSnapshot);
        }
      }
    }

    // 2. Web & Playwright Test Environment Fallback
    const audioSnapshot = this.suspendGameAudioForAd();
    try {
      const res = await this.showSimulatedVideoModal({ title, rewardDescription });
      if (res && res.rewarded) {
        this.levelsSinceLastInterstitial = 0;
        this.lastInterstitialTime = Date.now();
      }
      return res;
    } finally {
      if (audioSnapshot) {
        this.resumeGameAudioAfterAd(audioSnapshot);
      }
    }
  }

  /**
   * Controls the bottom 50px Banner Ad visibility:
   * - Hidden on Home Screen and in Campaign Levels 1-5
   * - Active from Campaign Level 6+ as well as Tower & Daily Trial modes
   */
  async updateBannerForLevel({ levelNumber = 1, isHomeActive = false, isSpecialMode = false } = {}) {
    const shouldShow = !isHomeActive && (isSpecialMode || levelNumber >= 6);
    if (shouldShow) {
      await this.showBannerAd();
    } else {
      await this.hideBannerAd();
    }
    return shouldShow;
  }

  async showBannerAd() {
    if (this.isNative) {
      if (this.isBannerVisible) return;
      await this.init();
      if (!this.admob || !this.canRequestAds || typeof this.admob.showBanner !== "function") {
        return;
      }

      if (typeof document !== "undefined" && document.body) {
        document.body.classList.add("native-banner-active", "has-banner-ad");
      }
      this.isBannerVisible = true;

      try {
        const adId = this.adUnits.ios.banner;
        const isTestUnit = adId.includes("3940256099942544");
        await this.admob.showBanner({
          adId,
          adSize: "ADAPTIVE_BANNER",
          position: "BOTTOM_CENTER",
          margin: 0,
          isTesting: isTestUnit
        });
      } catch (e) {
        console.warn("[AdMob] Banner notice:", e);
        this.isBannerVisible = false;
        if (typeof document !== "undefined" && document.body) {
          document.body.classList.remove("has-banner-ad", "native-banner-active");
        }
      }
      return;
    }

    // Web layout reservation
    if (typeof document !== "undefined" && document.body) {
      document.body.classList.add("has-banner-ad");
    }
    if (this.isBannerVisible) return;
    this.isBannerVisible = true;
    await this.init();
  }

  async hideBannerAd() {
    if (typeof document !== "undefined" && document.body) {
      document.body.classList.remove("has-banner-ad", "native-banner-active");
    }
    if (!this.isBannerVisible) return;
    this.isBannerVisible = false;

    if (this.isNative && this.admob && typeof this.admob.hideBanner === "function") {
      try {
        await this.admob.hideBanner();
      } catch (e) {
        console.warn("[AdMob] Hide banner notice:", e);
      }
    }
  }

  /**
   * Show Interstitial Ad:
   * - Never shown in Levels 1-9 (only starts at Level 10+)
   * - Triggered on Level 10 and then every 4 completed levels (e.g. 10, 14, 18, 22...)
   * - Respects a 3-minute minimum cooldown between interstitials/rewarded ads
   * @param {number} completedLevelNumber - 1-based level number (1..100)
   */
  async showInterstitialAd(completedLevelNumber = 0) {
    if (completedLevelNumber < 10) {
      return { shown: false, reason: "below_level_10" };
    }

    this.completedLevelCount++;
    this.levelsSinceLastInterstitial++;

    const isFirstEligible = !this.hasShownFirstInterstitial && completedLevelNumber >= 10;
    const isFourthLevel = this.levelsSinceLastInterstitial >= 4;

    if (!isFirstEligible && !isFourthLevel) {
      return { shown: false, reason: "frequency_cap" };
    }

    const now = Date.now();
    if (this.lastInterstitialTime > 0 && (now - this.lastInterstitialTime) < this.minInterstitialIntervalMs) {
      return { shown: false, reason: "cooldown" };
    }

    await this.init();
    if (this.isNative) {
      if (!this.admob || !this.canRequestAds) {
        return { shown: false, native: true, reason: "unavailable" };
      }
      let audioSnapshot = null;
      try {
        const adId = this.adUnits.ios.interstitial;
        const isTestUnit = adId.includes("3940256099942544");
        await this.admob.prepareInterstitial({ adId, isTesting: isTestUnit });
        audioSnapshot = this.suspendGameAudioForAd();
        await this.admob.showInterstitial();
        this.hasShownFirstInterstitial = true;
        this.levelsSinceLastInterstitial = 0;
        this.lastInterstitialTime = Date.now();
        return { shown: true, native: true };
      } catch (e) {
        console.warn("[AdMob] Interstitial notice:", e);
        return { shown: false, native: true, reason: "unavailable" };
      } finally {
        if (audioSnapshot) {
          this.resumeGameAudioAfterAd(audioSnapshot);
        }
      }
    }

    this.hasShownFirstInterstitial = true;
    this.levelsSinceLastInterstitial = 0;
    this.lastInterstitialTime = now;
    return { shown: true, native: false };
  }

  /**
   * Simulated Rewarded Video Overlay for Web & Test testing
   */
  showSimulatedVideoModal({ title, rewardDescription }) {
    return new Promise((resolve) => {
      let overlay = document.getElementById("adSimulatedOverlay");
      if (!overlay) {
        overlay = document.createElement("div");
        overlay.id = "adSimulatedOverlay";
        overlay.className = "ad-overlay-backdrop";
        document.body.appendChild(overlay);
      }

      let remainingSec = 5;
      overlay.innerHTML = `
        <div class="ad-modal-card">
          <div class="ad-header">
            <span class="ad-badge">ANZEIGE · TEST-WERBUNG</span>
            <span class="ad-timer" id="adTimerText">Noch ${remainingSec}s …</span>
          </div>
          <div class="ad-video-mockup">
            <div class="ad-pulse-ring"></div>
            <div class="ad-sponsor-icon">${typeof KOMA_ICONS !== "undefined" ? KOMA_ICONS.torii(40, "var(--cyan)") : ""}</div>
            <h3>${title}</h3>
            <p>${rewardDescription}</p>
            <div class="ad-progress-bar">
              <div class="ad-progress-fill" id="adProgressFill" style="width: 0%;"></div>
            </div>
          </div>
          <div class="ad-footer">
            <button class="ad-close-btn" id="adCloseBtn" disabled>Bitte kurz warten …</button>
          </div>
        </div>
      `;

      overlay.classList.add("active");

      const timerEl = document.getElementById("adTimerText");
      const progressEl = document.getElementById("adProgressFill");
      const closeBtn = document.getElementById("adCloseBtn");

      const stepMs = (typeof window !== "undefined" && (window.__FAST_TEST_ADS__ || navigator.webdriver)) ? 50 : 1000;
      const interval = setInterval(() => {
        remainingSec--;
        if (timerEl) {
          timerEl.textContent = remainingSec > 0 ? `Noch ${remainingSec}s …` : "✓ Belohnung bereit!";
        }
        if (progressEl) {
          progressEl.style.width = `${((5 - remainingSec) / 5) * 100}%`;
        }

        if (remainingSec <= 0) {
          clearInterval(interval);
          if (closeBtn) {
            closeBtn.disabled = false;
            closeBtn.textContent = "Belohnung einlösen ✓";
            closeBtn.classList.add("ready");
            closeBtn.onclick = () => {
              overlay.classList.remove("active");
              resolve({ rewarded: true });
            };
          }
        }
      }, stepMs);
    });
  }
}

if (typeof window !== "undefined") {
  window.adManager = new AdManager();
}
