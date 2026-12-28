(() => {
  "use strict";

  // ============================================================
  // SeedStudio Posting
  // app.js
  // MVP - Firestore masters + resilient sync
  // ============================================================

  // DEC-121: one activity selects 1–8 flyers; quantity stays common.
  const MULTI_FLYER_UI_ENABLED = true;
  let registerFlyerUi = null;
  let editFlyerUi = null;

  function flyerUiFactory() {
    const model = window.SeedStudioPostingRecordModel;
    const ui = window.SeedStudioPostingFlyerUi;
    if (!model || !ui) throw new Error("POSTING_MULTI_FLYER_UI_UNAVAILABLE");
    return ui.makeFlyerUi(model);
  }

  function flyerIdsForDisplay(record) {
    return window.SeedStudioPostingRecordModel?.getFlyerIds(record) ||
      (record?.flyerId ? [record.flyerId] : []);
  }

  function flyerNamesText(record) {
    return flyerIdsForDisplay(record).map(id => names.flyer(id)).join("・");
  }

  function flyerNamesHtml(record) { return escapeHtml(flyerNamesText(record)); }

  function renderRegisterFlyerChoices() {
    if (!MULTI_FLYER_UI_ENABLED) return;
    const select = $("#flyerSelect");
    const container = $("#flyerChoices");
    if (!select || !container) throw new Error("FLYER_CONTROLS_MISSING");
    select.closest(".form-field")?.classList.add("is-hidden");
    $("#flyerChoicesField")?.classList.remove("is-hidden");
    registerFlyerUi?.destroy();
    registerFlyerUi = flyerUiFactory().mount({
      container,document,mode:"new",flyers:master.flyers,
      selectedIds:state.draft.flyerIds || [],resolveLabel:names.flyer,
      onChange(ids) {
        state.draft.flyerIds = ids;
        state.draft.flyerId = ids[0] || "";
      }
    });
  }

  function renderEditFlyerChoices() {
    if (!MULTI_FLYER_UI_ENABLED) return;
    const select = $("#historyEditFlyer");
    const container = $("#historyEditFlyerChoices");
    if (!select || !container) throw new Error("HISTORY_FLYER_CONTROLS_MISSING");
    select.closest(".form-field")?.classList.add("is-hidden");
    $("#historyEditFlyerChoicesField")?.classList.remove("is-hidden");
    editFlyerUi?.destroy();
    editFlyerUi = flyerUiFactory().mount({
      container,document,mode:"edit",flyers:master.flyers,
      selectedIds:state.editDraft.flyerIds,resolveLabel:names.flyer,
      onChange(ids) {
        state.editDraft.flyerIds = ids;
        state.editDraft.flyerId = ids[0] || "";
      }
    });
  }

  const STORAGE_KEY = "seedstudio-posting-v0.1-records";
  const PENDING_STORAGE_KEY = "seedstudio-posting-v0.1-pending";

  const DEFAULT_CENTER = {
    lat: 35.6074,
    lng: 140.1065
  };

  const DEFAULT_ZOOM = 14;

  // ============================================================
  // Firestore masters
  //
  // Phase 4:
  // staff / flyers は Firestore の
  // postingStaff / postingFlyers を正本として使用する。
  //
  // Participants は Phase 2 から
  // users + postingParticipants を使用。
  // ============================================================

  const master = {
    staff: [],
    flyers: []
  };

  // 過去の職員IDを履歴表示で解決するため保持
  const legacyStaffNames = {
    S0001: "大久保 和恵",
    S0002: "宮 麻衣子",
    S0003: "鈴木 由香",
    S0004: "小野 瑞季",
    S0005: "番場 みづい",
    S0006: "田島 雄弥",
    S0007: "山本 耕平",
    S0008: "井伊 啓"
  };

  // 過去履歴表示用の最低限の互換ラベル。
  // 新規登録の候補には使用しない。
  const legacyFlyerNames = {
    F0001: "SeedStudio 事業所案内 2026-10"
  };

  // 旧Postingテストデータ表示互換
  const legacyParticipantNames = {
    U0001: "長島 栄一",
    U0002: "佐藤 彩衣",
    U0003: "能瀬 望結",
    U0004: "出口 朋茄",
    U0005: "安田 孝博",
    U0006: "小山 悟",
    U0007: "宮 麻衣子",
    U0008: "鈴木 由香",
    U0009: "小野 瑞季",
    U0010: "冨樫 浩一",
    U0011: "黒川 裕明",
    U0012: "久保田 真琴",
    U0013: "白澤 英哉"
  };

  const state = {
    currentView: "home",

    authState: {
      signedIn: false,
      authorized: false,
      user: null,
      staff: null
    },

    // Firestoreから取得したSSS利用者
    participantCandidates: [],

    // 履歴・成果の氏名解決用。利用終了者も含む users 全件。
    participantDirectory: [],

    // postingEnabled === true の利用者
    postingParticipants: [],

    participantLoading: false,
    participantError: null,

    masterLoading: false,
    masterReady: false,
    masterError: null,

    mapPoints: [],
    draft: {},
    lastSavedRecord: null,

    mapsPromise: null,

    postingMap: null,
    postingPolygon: null,
    postingMarkers: [],
    postingHistoryPolygons: [],

    confirmMap: null,
    confirmPolygon: null,

    historyMap: null,
    historyPolygons: [],

    selectedHistoryRecordId: null,
    historyDetailMap: null,
    historyDetailPolygon: null,

    editDraft: null,
    editMapPoints: [],
    editMap: null,
    editPolygon: null,
    editMarkers: [],

    historyLogLoadToken: 0,
    deleteDraft: null
  };

  const milestoneSteps = [
    10000,
    50000,
    100000,
    250000,
    500000
  ];

  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => [...document.querySelectorAll(selector)];

  // ============================================================
  // Generic helpers
  // ============================================================

  function todayIso() {
    const now = new Date();
    const local = new Date(
      now.getTime() - now.getTimezoneOffset() * 60000
    );

    return local.toISOString().slice(0, 10);
  }

  function currentYm() {
    return todayIso().slice(0, 7);
  }

  function formatNumber(value) {
    return Number(value || 0).toLocaleString("ja-JP");
  }

  function caloriesFromSteps(steps) {
    return Math.round(
      Number(steps || 0) * 0.05
    );
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function getParticipantById(id) {
    return (
      state.participantDirectory.find(
        (item) => item.personId === id
      ) ||
      state.participantCandidates.find(
        (item) => item.personId === id
      ) ||
      state.postingParticipants.find(
        (item) => item.personId === id
      ) ||
      null
    );
  }

  const names = {
    staff(id) {
      return (
        master.staff.find((item) => item.id === id)?.name ||
        legacyStaffNames[id] ||
        id
      );
    },

    participant(id) {
      return (
        getParticipantById(id)?.name ||
        legacyParticipantNames[id] ||
        id
      );
    },

    flyer(id) {
      return (
        master.flyers.find((item) => item.id === id)?.name ||
        legacyFlyerNames[id] ||
        id
      );
    }
  };

  // ============================================================
  // Authentication UI
  // ============================================================

  function setRegistrationAvailability(enabled) {
    const button = document.querySelector(
      '[data-nav="register-basic"]'
    );

    if (!button) {
      return;
    }

    button.disabled = !enabled;
    button.style.opacity = enabled ? "1" : "0.55";
  }

  function renderAuthState() {
    const auth = state.authState;

    const loading = $("#authLoading");
    const signedOut = $("#authSignedOut");
    const signedIn = $("#authSignedIn");

    if (!loading || !signedOut || !signedIn) {
      return;
    }

    loading.classList.add("is-hidden");

    if (!auth.signedIn) {
      signedOut.classList.remove("is-hidden");
      signedIn.classList.add("is-hidden");
      setRegistrationAvailability(false);
      return;
    }

    signedOut.classList.add("is-hidden");
    signedIn.classList.remove("is-hidden");

    const userName = $("#authUserName");
    const userEmail = $("#authUserEmail");
    const permissionStatus = $("#authPermissionStatus");

    if (userName) {
      userName.textContent =
        auth.user?.displayName ||
        auth.user?.email ||
        "ログイン中";
    }

    if (userEmail) {
      userEmail.textContent = auth.user?.email || "";
    }

    if (!permissionStatus) {
      return;
    }

    if (auth.authorized) {
      permissionStatus.textContent =
        "✓ SeedStudio職員として認証済み";

      permissionStatus.style.color = "#2F6D4F";

      setRegistrationAvailability(
        state.masterReady
      );
    } else {
      permissionStatus.textContent =
        "このGoogleアカウントはSeedStudio職員として登録されていません";

      permissionStatus.style.color = "#B54848";

      setRegistrationAvailability(false);
    }
  }

  function showAuthError(message) {
    $("#authLoading")?.classList.add("is-hidden");
    $("#authSignedOut")?.classList.remove("is-hidden");

    setRegistrationAvailability(false);
    console.error(message);
  }

  // ============================================================
  // Posting record repository
  // ============================================================

  const dataRepository = {
    cache: [],
    mode: "loading",

    loadLocal() {
      const raw = localStorage.getItem(STORAGE_KEY);

      if (!raw) {
        return [];
      }

      try {
        return JSON.parse(raw);
      } catch (error) {
        console.warn(
          "Local data parse failed.",
          error
        );

        return [];
      }
    },

    saveLocal(records) {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(records)
      );
    },

    loadPending() {
      const raw =
        localStorage.getItem(
          PENDING_STORAGE_KEY
        );

      if (!raw) {
        return [];
      }

      try {
        const records =
          JSON.parse(raw);

        return Array.isArray(records)
          ? records
          : [];
      } catch (error) {
        console.warn(
          "Pending data parse failed.",
          error
        );

        return [];
      }
    },

    savePending(records) {
      localStorage.setItem(
        PENDING_STORAGE_KEY,
        JSON.stringify(
          Array.isArray(records)
            ? records
            : []
        )
      );
    },

    upsertCache(record) {
      const index =
        this.cache.findIndex(
          (item) =>
            item.id ===
            record.id
        );

      if (index >= 0) {
        this.cache[index] =
          record;
      } else {
        this.cache.push(
          record
        );
      }

      this.cache.sort(
        (a, b) =>
          (b.postingDate || "")
            .localeCompare(
              a.postingDate || ""
            )
      );
    },

    mergeRecords(
      primary,
      secondary
    ) {
      const map =
        new Map();

      [
        ...(primary || []),
        ...(secondary || [])
      ].forEach(
        (record) => {
          if (
            record?.id
          ) {
            map.set(
              record.id,
              record
            );
          }
        }
      );

      return [...map.values()]
        .sort(
          (a, b) =>
            (b.postingDate || "")
              .localeCompare(
                a.postingDate || ""
              )
        );
    },

    addPending(record) {
      const pending =
        this.loadPending();

      const index =
        pending.findIndex(
          (item) =>
            item.id ===
            record.id
        );

      if (index >= 0) {
        pending[index] =
          record;
      } else {
        pending.push(
          record
        );
      }

      this.savePending(
        pending
      );
    },

    async syncPending() {
      if (
        !state.authState.authorized ||
        !window.SeedStudioFirestore
      ) {
        return {
          synced: 0,
          remaining:
            this.loadPending()
              .length
        };
      }

      const pending =
        this.loadPending();

      if (!pending.length) {
        this.mode =
          "firestore";

        return {
          synced: 0,
          remaining: 0
        };
      }

      const remaining = [];
      let synced = 0;

      for (
        const record of pending
      ) {
        try {
          if (isStaffOnly(record) && record.createdByUid !== state.authState.user?.uid) throw new Error("POSTING_QUEUE_OWNER_MISMATCH");
          const saved =
            await window.SeedStudioFirestore
              .savePostingRecord(
                record
              );

          this.upsertCache(
            saved
          );

          synced += 1;
        } catch (error) {
          console.warn(
            "Pending Posting sync failed.",
            record?.id,
            error
          );

          remaining.push(
            record
          );
        }
      }

      this.savePending(
        remaining
      );

      this.saveLocal(
        this.cache
      );

      this.mode =
        remaining.length
          ? "pending"
          : "firestore";

      return {
        synced,
        remaining:
          remaining.length
      };
    },

    async waitForFirebaseBridge(timeoutMs = 10000) {
      const started = Date.now();

      while (
        !window.SeedStudioFirestore ||
        !window.SeedStudioAuth
      ) {
        if (Date.now() - started > timeoutMs) {
          throw new Error(
            "Firebase bridge timeout"
          );
        }

        await sleep(100);
      }
    },

    async initialize() {
      try {
        await this.waitForFirebaseBridge();

        const authState =
          await window.SeedStudioAuth.waitUntilReady();

        state.authState = authState;
        renderAuthState();

        if (!authState.authorized) {
          this.cache = this.loadLocal();
          this.mode = "auth-required";
          return;
        }

        await Promise.all([
          this.reloadFromFirestore(),
          participantRepository.reload(),
          masterRepository.reload()
        ]);
      } catch (error) {
        console.error(
          "Firebase initialization failed.",
          error
        );

        this.cache = this.loadLocal();
        this.mode = "local";

        state.authState = {
          signedIn: false,
          authorized: false,
          user: null,
          staff: null
        };

        showAuthError(
          "Firebase認証を初期化できませんでした。"
        );
      }
    },

    load() {
      return [...this.cache];
    },

    // Normal application views ignore logically deleted records.
    // Legacy records without status are treated as active.
    loadActive() {
      const model =
        window.SeedStudioPostingRecordModel;

      if (!model) {
        return this.load().filter(
          (record) =>
            record?.status !==
            "deleted"
        );
      }

      return model.filterActive(
        this.cache
      );
    },

    async reloadFromFirestore() {
      if (!state.authState.authorized) {
        return;
      }

      const records =
        await window.SeedStudioFirestore
          .listPostingRecords();

      const pending =
        this.loadPending();

      // Firestore再読込時も未同期レコードを消さない。
      // 同じIDの場合は pending 側を優先する。
      this.cache =
        this.mergeRecords(
          records,
          pending
        );

      this.mode =
        pending.length
          ? "pending"
          : "firestore";

      this.saveLocal(
        this.cache
      );

      // 通信が復旧していれば、その場で再送する。
      await this.syncPending();
    },

    async add(record) {
      if (!state.authState.authorized) {
        throw new Error(
          "LOGIN_REQUIRED"
        );
      }

      try {
        const saved =
          await window.SeedStudioFirestore
            .savePostingRecord(
              record
            );

        this.upsertCache(
          saved
        );

        this.saveLocal(
          this.cache
        );

        this.mode =
          this.loadPending().length
            ? "pending"
            : "firestore";

        return {
          mode: "firestore",
          record: saved
        };
      } catch (error) {
        console.error(
          "Firestore save failed.",
          error
        );

        const saveState = window.SeedStudioPostingP03Core.classifySaveError(error);
        record = {...record, syncIssue: saveState === "retryable" ? "pending" : "review"};
        // 保存失敗時は通常キャッシュとは別の
        // 未同期キューにも必ず保持する。
        this.addPending(
          record
        );

        this.upsertCache(
          record
        );

        this.saveLocal(
          this.cache
        );

        this.mode =
          "pending";

        return {
          mode: record.syncIssue,
          record
        };
      }
    },

    async update(
      postingId,
      expectedVersion,
      changes,
      reason = ""
    ) {
      if (!state.authState.authorized) {
        throw new Error(
          "LOGIN_REQUIRED"
        );
      }

      if (
        !navigator.onLine ||
        !window.SeedStudioFirestore
      ) {
        throw new Error(
          "POSTING_EDIT_ONLINE_REQUIRED"
        );
      }

      const saved =
        await window.SeedStudioFirestore
          .updatePostingRecord(
            postingId,
            expectedVersion,
            changes,
            reason
          );

      this.upsertCache(
        saved
      );

      this.saveLocal(
        this.cache
      );

      this.mode =
        this.loadPending().length
          ? "pending"
          : "firestore";

      return saved;
    },

    async softDelete(
      postingId,
      expectedVersion,
      reason,
      comment = ""
    ) {
      if (!state.authState.authorized) {
        throw new Error(
          "LOGIN_REQUIRED"
        );
      }

      if (
        state.authState
          ?.staff
          ?.role !==
        "admin"
      ) {
        throw new Error(
          "POSTING_ADMIN_REQUIRED"
        );
      }

      if (
        !navigator.onLine ||
        !window.SeedStudioFirestore
      ) {
        throw new Error(
          "POSTING_DELETE_ONLINE_REQUIRED"
        );
      }

      const saved =
        await window.SeedStudioFirestore
          .softDeletePostingRecord(
            postingId,
            expectedVersion,
            reason,
            comment
          );

      this.upsertCache(
        saved
      );

      this.saveLocal(
        this.cache
      );

      this.mode =
        this.loadPending().length
          ? "pending"
          : "firestore";

      return saved;
    }
  };

  // ============================================================
  // Posting master repository
  // ============================================================

  const masterRepository = {
    async reload() {
      if (!state.authState.authorized) {
        state.masterReady = false;
        return;
      }

      state.masterLoading = true;
      state.masterError = null;
      state.masterReady = false;

      try {
        const [
          staff,
          flyers
        ] =
          await Promise.all([
            window.SeedStudioFirestore
              .listPostingStaff(),

            window.SeedStudioFirestore
              .listPostingFlyers()
          ]);

        master.staff =
          (Array.isArray(staff)
            ? staff
            : []
          ).map(
            (item) => ({
              id:
                item.staffId,

              name:
                item.name,

              active:
                item.active === true,

              displayOrder:
                Number(
                  item.displayOrder ||
                  0
                )
            })
          );

        master.flyers =
          (Array.isArray(flyers)
            ? flyers
            : []
          ).map(
            (item) => ({
              id:
                item.flyerId,

              name:
                item.name,

              active:
                item.active === true,

              displayOrder:
                Number(
                  item.displayOrder ||
                  0
                )
            })
          );

        const hasActiveStaff =
          master.staff.some(
            (item) =>
              item.active
          );

        const hasActiveFlyer =
          master.flyers.some(
            (item) =>
              item.active
          );

        state.masterReady =
          hasActiveStaff &&
          hasActiveFlyer;

        renderMasters();
        renderAuthState();

      } catch (error) {
        console.error(
          "Posting master load failed.",
          error
        );

        master.staff = [];
        master.flyers = [];

        state.masterError =
          error;

        state.masterReady =
          false;

        renderMasters();
        renderAuthState();

        throw error;

      } finally {
        state.masterLoading =
          false;
      }
    }
  };


  // ============================================================
  // Participant repository
  // ============================================================

  const participantRepository = {
    async reload() {
      if (!state.authState.authorized) {
        state.participantCandidates = [];
        state.postingParticipants = [];
        return;
      }

      state.participantLoading = true;
      state.participantError = null;

      renderParticipantLoadingStates();

      try {
        const [
          candidates,
          directory
        ] =
          await Promise.all([
            window.SeedStudioFirestore
              .listPostingParticipantCandidates(),

            window.SeedStudioFirestore
              .listAllUsers()
          ]);

        state.participantCandidates =
          Array.isArray(candidates)
            ? [...candidates]
            : [];

        state.participantDirectory =
          Array.isArray(directory)
            ? [...directory]
            : [];

        state.postingParticipants =
          state.participantCandidates.filter(
            (person) =>
              person.postingEnabled === true
          );

        renderParticipantUI();
      } catch (error) {
        console.error(
          "Participant master load failed.",
          error
        );

        state.participantError = error;
        state.participantCandidates = [];
        state.participantDirectory = [];
        state.postingParticipants = [];

        renderParticipantUI();
      } finally {
        state.participantLoading = false;
        renderParticipantLoadingStates();

        // 読み込み完了後に候補一覧を再描画する。
        // これにより、検索操作をしなくても未登録利用者が最初から表示される。
        renderParticipantUI();
      }
    },

    async setEnabled(personId, enabled) {
      if (!state.authState.authorized) {
        throw new Error(
          "Authentication required."
        );
      }

      await window.SeedStudioFirestore
        .setPostingParticipantEnabled(
          personId,
          enabled
        );

      await this.reload();
    }
  };

  // ============================================================
  // Participant UI helpers
  // ============================================================

  function phaseLabelHtml(person) {
    const phase =
      person.phase || "ACTIVE";

    const label =
      person.phaseLabel ||
      (phase === "TRIAL"
        ? "体験中"
        : "利用中");

    const style =
      phase === "TRIAL"
        ? "background:#FFF1D8;color:#8A6020;"
        : "background:#E8F3EC;color:#2F6D4F;";

    return `
      <span
        style="
          display:inline-flex;
          align-items:center;
          padding:4px 8px;
          border-radius:999px;
          font-size:11px;
          font-weight:700;
          ${style}
        "
      >
        ${escapeHtml(label)}
      </span>
    `;
  }

  function renderParticipantLoadingStates() {
    $("#participantListLoading")
      ?.classList.toggle(
        "is-hidden",
        !state.participantLoading
      );

    $("#postingParticipantCurrentLoading")
      ?.classList.toggle(
        "is-hidden",
        !state.participantLoading
      );

    $("#postingParticipantCandidateLoading")
      ?.classList.toggle(
        "is-hidden",
        !state.participantLoading
      );
  }

  function renderParticipantList() {
    const list = $("#participantList");
    const empty = $("#participantListEmpty");

    if (!list) {
      return;
    }

    if (
      state.participantError ||
      state.participantLoading
    ) {
      list.innerHTML = "";
      empty?.classList.add("is-hidden");
      return;
    }

    const selectedIds =
      new Set(
        state.draft.participantIds ||
        []
      );

    const participants =
      [...state.postingParticipants].sort(
        (a, b) =>
          String(a.name || "").localeCompare(
            String(b.name || ""),
            "ja"
          )
      );

    list.innerHTML =
      participants
        .map(
          (person) => `
            <label class="checkbox-row ${
              selectedIds.has(person.personId)
                ? "is-selected"
                : ""
            }">
              <input
                type="checkbox"
                value="${escapeHtml(
                  person.personId
                )}"
                ${
                  selectedIds.has(person.personId)
                    ? "checked"
                    : ""
                }
              >
              <span
                style="
                  display:flex;
                  align-items:center;
                  justify-content:space-between;
                  gap:10px;
                  width:100%;
                "
              >
                <span>
                  ${escapeHtml(person.name)}
                </span>

                ${phaseLabelHtml(person)}
              </span>
            </label>
          `
        )
        .join("");

    empty?.classList.toggle(
      "is-hidden",
      participants.length > 0
    );
  }

  function renderParticipantManagerCurrent() {
    const list =
      $("#postingParticipantCurrentList");

    const empty =
      $("#postingParticipantCurrentEmpty");

    const count =
      $("#postingParticipantCount");

    if (!list) {
      return;
    }

    const participants =
      [...state.postingParticipants].sort(
        (a, b) =>
          String(a.name || "").localeCompare(
            String(b.name || ""),
            "ja"
          )
      );

    if (count) {
      count.textContent =
        `${participants.length}名`;
    }

    list.innerHTML =
      participants
        .map(
          (person) => `
            <div
              class="checkbox-row"
              style="
                display:flex;
                align-items:center;
                justify-content:space-between;
                gap:10px;
              "
            >
              <span
                style="
                  min-width:0;
                  flex:1;
                  display:flex;
                  align-items:center;
                  justify-content:space-between;
                  gap:8px;
                "
              >
                <span>
                  ${escapeHtml(person.name)}
                </span>

                ${phaseLabelHtml(person)}
              </span>

              <button
                class="button button--secondary js-remove-posting-participant"
                type="button"
                data-person-id="${escapeHtml(
                  person.personId
                )}"
                style="
                  flex:none;
                  width:auto;
                  padding:8px 10px;
                  margin:0;
                  font-size:12px;
                "
              >
                非表示
              </button>
            </div>
          `
        )
        .join("");

    empty?.classList.toggle(
      "is-hidden",
      participants.length > 0
    );
  }

  function renderParticipantManagerCandidates() {
    const list =
      $("#postingParticipantCandidateList");

    const empty =
      $("#postingParticipantCandidateEmpty");

    const error =
      $("#postingParticipantCandidateError");

    if (!list) {
      return;
    }

    error?.classList.toggle(
      "is-hidden",
      !state.participantError
    );

    if (
      state.participantLoading ||
      state.participantError
    ) {
      list.innerHTML = "";
      empty?.classList.add("is-hidden");
      return;
    }

    const searchText =
      ($("#postingParticipantSearch")
        ?.value || "")
        .trim()
        .toLocaleLowerCase("ja");

    const candidates =
      state.participantCandidates
        .filter(
          (person) => {
            if (
              person.postingEnabled === true
            ) {
              return false;
            }

            if (!searchText) {
              return true;
            }

            return String(
              person.name || ""
            )
              .toLocaleLowerCase("ja")
              .includes(searchText);
          }
        )
        .sort(
          (a, b) =>
            String(a.name || "").localeCompare(
              String(b.name || ""),
              "ja"
            )
        );

    list.innerHTML =
      candidates
        .map(
          (person) => `
            <article
              class="history-item"
              style="
                display:flex;
                align-items:center;
                justify-content:space-between;
                gap:12px;
              "
            >
              <div
                style="
                  min-width:0;
                  flex:1;
                "
              >
                <b
                  style="
                    display:block;
                    margin-bottom:5px;
                  "
                >
                  ${escapeHtml(person.name)}
                </b>

                ${phaseLabelHtml(person)}
              </div>

              <button
                class="button button--primary js-add-posting-participant"
                type="button"
                data-person-id="${escapeHtml(
                  person.personId
                )}"
                style="
                  flex:none;
                  width:auto;
                  padding:9px 12px;
                  margin:0;
                  font-size:13px;
                "
              >
                追加
              </button>
            </article>
          `
        )
        .join("");

    empty?.classList.toggle(
      "is-hidden",
      candidates.length > 0
    );
  }

  function renderAchievementParticipantSelect() {
    const select =
      $("#achievementParticipantSelect");

    if (!select) {
      return;
    }

    const previous =
      select.value;

    const idsInHistory =
      new Set(
        dataRepository
          .loadActive()
          .flatMap(
            (record) =>
              (record.participants || [])
                .map(
                  (participant) =>
                    participant.participantId
                )
          )
      );

    const combined =
      new Map();

    state.participantCandidates.forEach(
      (person) => {
        combined.set(
          person.personId,
          person
        );
      }
    );

    idsInHistory.forEach(
      (personId) => {
        if (!combined.has(personId)) {
          combined.set(
            personId,
            {
              personId,
              name:
                legacyParticipantNames[
                  personId
                ] || personId
            }
          );
        }
      }
    );

    const participants =
      [...combined.values()].sort(
        (a, b) =>
          String(a.name || "").localeCompare(
            String(b.name || ""),
            "ja"
          )
      );

    select.innerHTML =
      participants
        .map(
          (person) =>
            `<option value="${escapeHtml(
              person.personId
            )}">${escapeHtml(
              person.name
            )}</option>`
        )
        .join("");

    if (
      previous &&
      participants.some(
        (person) =>
          person.personId ===
          previous
      )
    ) {
      select.value = previous;
    }
  }

  function renderParticipantUI() {
    renderParticipantList();
    renderParticipantManagerCurrent();
    renderParticipantManagerCandidates();
    renderAchievementParticipantSelect();
  }

  async function openParticipantManager() {
    if (!state.authState.authorized) {
      alert(
        "Googleログインが必要です。"
      );
      return;
    }

    syncStep1();

    // 管理画面を開くたびに検索条件をクリアし、
    // 未登録利用者を最初から一覧表示する。
    const searchInput =
      $("#postingParticipantSearch");

    if (searchInput) {
      searchInput.value = "";
    }

    navigate(
      "participant-manager"
    );

    await participantRepository.reload();
  }

  async function handleParticipantToggle(
    personId,
    enabled,
    button
  ) {
    if (!personId) {
      return;
    }

    const originalText =
      button?.textContent || "";

    if (button) {
      button.disabled = true;
      button.textContent =
        enabled
          ? "追加中…"
          : "変更中…";
    }

    try {
      await participantRepository
        .setEnabled(
          personId,
          enabled
        );

      if (!enabled) {
        state.draft.participantIds =
          (
            state.draft
              .participantIds ||
            []
          ).filter(
            (id) =>
              id !==
              personId
          );

        delete state.draft
          .participantSteps[
            personId
          ];
      }

      renderParticipantUI();
    } catch (error) {
      console.error(
        "Posting participant update failed.",
        error
      );

      alert(
        "参加者設定を更新できませんでした。"
      );

      if (button) {
        button.disabled = false;
        button.textContent = originalText;
      }
    }
  }

  // ============================================================
  // Google Maps
  // ============================================================

  function getMapsApiKey() {
    return (
      window.SEEDSTUDIO_CONFIG
        ?.googleMapsApiKey ||
      ""
    );
  }

  function isConfiguredMapsKey(key) {
    return (
      !!key &&
      !key.includes(
        "PASTE_YOUR_GOOGLE_MAPS_API_KEY_HERE"
      )
    );
  }

  function setMapStatus(
    selector,
    message,
    isError = false
  ) {
    const element = $(selector);

    if (!element) {
      return;
    }

    element.textContent = message;
    element.classList.toggle(
      "is-error",
      isError
    );
    element.classList.remove(
      "is-hidden"
    );
  }

  function hideMapStatus(selector) {
    $(selector)?.classList.add(
      "is-hidden"
    );
  }

  function loadGoogleMaps() {
    if (window.google?.maps) {
      return Promise.resolve(
        window.google.maps
      );
    }

    if (state.mapsPromise) {
      return state.mapsPromise;
    }

    const key = getMapsApiKey();

    if (!isConfiguredMapsKey(key)) {
      state.mapsPromise =
        Promise.reject(
          new Error(
            "Google Maps APIキーが未設定です。"
          )
        );

      return state.mapsPromise;
    }

    state.mapsPromise =
      new Promise(
        (resolve, reject) => {
          window.__seedStudioMapsReady =
            () => {
              resolve(
                window.google.maps
              );
            };

          const script =
            document.createElement(
              "script"
            );

          script.src =
            "https://maps.googleapis.com/maps/api/js" +
            "?key=" +
            encodeURIComponent(key) +
            "&callback=__seedStudioMapsReady" +
            "&v=weekly";

          script.async = true;
          script.defer = true;

          script.onerror =
            () => {
              reject(
                new Error(
                  "Google Mapsを読み込めませんでした。"
                )
              );
            };

          document.head.appendChild(
            script
          );
        }
      );

    return state.mapsPromise;
  }

  function toLatLngPath(coordinates) {
    return (
      coordinates || []
    ).map(
      ([lng, lat]) => ({
        lat,
        lng
      })
    );
  }

  function fitMapToCoordinates(
    map,
    coordinates,
    fallbackCenter =
      DEFAULT_CENTER
  ) {
    if (!map) {
      return;
    }

    if (!coordinates?.length) {
      map.setCenter(
        fallbackCenter
      );
      map.setZoom(
        DEFAULT_ZOOM
      );
      return;
    }

    const bounds =
      new google.maps.LatLngBounds();

    coordinates.forEach(
      ([lng, lat]) => {
        bounds.extend({
          lat,
          lng
        });
      }
    );

    if (coordinates.length === 1) {
      map.setCenter({
        lat:
          coordinates[0][1],
        lng:
          coordinates[0][0]
      });

      map.setZoom(17);
    } else {
      map.fitBounds(
        bounds,
        36
      );
    }
  }

  function getGeoRecords() {
    return dataRepository
      .loadActive()
      .filter(
        (record) =>
          record.area?.type ===
            "Polygon" &&
          Array.isArray(
            record.area.coordinates
          ) &&
          record.area.coordinates
            .length >= 3
      );
  }

  // ============================================================
  // Draft
  // ============================================================


  function isStaffOnly(record) { return record?.activityType === "staffOnly"; }
  function staffStepsValue(selector) {
    const input = $(selector);
    if (!input || input.validity.badInput) throw new Error("INVALID_STAFF_STEPS");
    return window.SeedStudioPostingRecordModel.parseStaffSteps(input.value);
  }
  let registrationAccessCheck = 0;
  async function selectActivityType() {
    const check = ++registrationAccessCheck;
    const draft = state.draft;
    const type = $("#activityTypeSelect")?.value || "normal";
    draft.activityType = type;
    draft.staffSteps = null;
    const status = $("#staffIdentityStatus");
    const select = $("#staffSelect");
    select.disabled = type === "staffOnly";
    $$("#participantList input").forEach(input => {input.disabled = type === "staffOnly"; input.checked = false;});
    draft.participantIds = [];
    delete draft.registrationMode;
    if (type !== "staffOnly") {status.textContent = ""; return;}
    // Keep the user's current staff choice while checking delegated access.
    const previouslySelectedStaffId = select.value || draft.staffId || "";
    draft.createdByUid = state.authState.user?.uid || "";
    status.textContent = "職員登録権限を確認しています…";
    try {
      const access = await window.SeedStudioFirestore.getPostingRegistrationAccess();
      if (check !== registrationAccessCheck || state.draft !== draft || !isStaffOnly(draft) ||
          draft.createdByUid !== access.uid || state.authState.user?.uid !== access.uid) return;
      if (access.delegated) {
        draft.registrationMode = "delegated";
        select.disabled = false;
        const validPreviousSelection = master.staff.some(item =>
          item.active && item.id === previouslySelectedStaffId);
        draft.staffId = validPreviousSelection ? previouslySelectedStaffId : "";
        select.value = draft.staffId;
        status.textContent = "会社共通アカウントの代理登録です。活動した職員を選択してください。利用者は0名です。";
      } else {
        draft.staffId = access.staffId;
        select.value = access.staffId;
        status.textContent = "職員本人の活動として登録します。参加利用者は0名です。";
      }
      draft.staffIds = selectedStaffIds(draft.staffId,
        selectedCollaboratorIds("#postingStaffCollaborators"), draft.staffIds);
      renderStaffCollaborators();
    } catch (error) {
      if (check !== registrationAccessCheck || state.draft !== draft || !isStaffOnly(draft)) return;
      status.textContent = "職員登録の権限を確認できません。登録を停止しています。管理者へ確認してください。";
    }
  }

  function resetDraft() {
    if ($("#activityTypeSelect")) $("#activityTypeSelect").value = "normal";
    if ($("#staffSelect")) $("#staffSelect").disabled = false;
    if ($("#staffIdentityStatus")) $("#staffIdentityStatus").textContent = "";
    $$("#participantList input").forEach(input => {input.disabled = false;});
    state.mapPoints = [];

    const activeStaff =
      master.staff.filter(
        (item) =>
          item.active
      );

    const preferredStaff =
      activeStaff.find(
        (item) =>
          item.id ===
          "S0006"
      ) ||
      activeStaff[0] ||
      null;

    const activeFlyers =
      master.flyers.filter(
        (item) =>
          item.active
      );

    state.draft = {
      postingDate:
        todayIso(),

      staffId:
        preferredStaff
          ?.id ||
        "",
      staffIds: preferredStaff?[preferredStaff.id]:[],

      flyerId:
        activeFlyers[0]
          ?.id ||
        "",

      participantIds:
        [],

      area:
        null,

      quantity:
        0,

      participantSteps:
        {}
    };

    if (MULTI_FLYER_UI_ENABLED) {
      state.draft.flyerIds = [];
      state.draft.flyerId = "";
    }

    if ($("#postingDate")) {
      $("#postingDate").value =
        state.draft.postingDate;
    }

    if ($("#staffSelect")) {
      $("#staffSelect").value =
        state.draft.staffId;
    }

    if ($("#flyerSelect")) {
      $("#flyerSelect").value =
        state.draft.flyerId;
    }

    if ($("#quantityInput")) {
      $("#quantityInput").value =
        "";
    }

    renderRegisterFlyerChoices();
    renderStaffCollaborators();
    renderParticipantList();
    clearDraftMapGraphics();
  }

  // ============================================================
  // Navigation
  // ============================================================

  // P06: lightweight flyer management, no new state machine.
  function renderFlyerManager() {
    const list=$('#postingFlyerManagerList');
    if (!list) return;
    list.replaceChildren();
    const add=$('#postingFlyerManagerAdd');
    if(add) add.disabled=flyerManagerBusy || !state.authState.authorized;
    if (!state.authState.authorized) {
      list.textContent='職員としてログインしてください。';return;
    }
    for (const flyer of master.flyers) {
      const item=document.createElement('div');
      item.className='card';
      item.style.marginBottom='10px';
      const name=document.createElement('strong');name.textContent=flyer.name;
      const status=document.createElement('span');
      status.textContent=flyer.active?' 使用中':' アーカイブ済み';
      const rename=document.createElement('button');rename.type='button';
      rename.className='button button--secondary';rename.textContent='名前変更';
      rename.disabled=flyerManagerBusy;
      rename.addEventListener('click',async()=>{
        const next=window.prompt('チラシ名を入力',flyer.name);
        if(next===null || next.trim()===flyer.name)return;
        await handleFlyerManagerWrite(()=>window.SeedStudioFirestore.updatePostingFlyer(flyer.id,{name:next}));
      });
      const archive=document.createElement('button');archive.type='button';
      archive.className='button button--secondary';archive.textContent='アーカイブ';
      archive.disabled=flyerManagerBusy || !flyer.active;
      archive.addEventListener('click',async()=>{
        if(!window.confirm('このチラシを新しい配布の候補から外しますか？過去の履歴は残ります。'))return;
        await handleFlyerManagerWrite(()=>window.SeedStudioFirestore.updatePostingFlyer(flyer.id,{active:false}));
      });
      item.append(name,status,rename,archive);list.append(item);
    }
  }
  let flyerManagerBusy=false;
  async function handleFlyerManagerWrite(action) {
    if(flyerManagerBusy)return;
    flyerManagerBusy=true;
    let committed=false;
    const buttons=[...document.querySelectorAll('[data-view="flyer-manager"] button')];
    buttons.forEach(button=>button.disabled=true);
    try {
      await action();
      committed=true;
      await masterRepository.reload();
      renderFlyerManager();
    } catch(error) {
      console.error('Flyer management failed',error);
      window.alert(committed ? '保存は完了しましたが一覧を更新できませんでした。再読込してください。' : '保存を確認できませんでした。一覧を再読込し、追加済みか確認してください。');
    } finally {flyerManagerBusy=false; buttons.forEach(button=>button.disabled=false); renderFlyerManager();}
  }

  function navigate(view) {
    state.currentView = view;

    $$(".view").forEach(
      (element) => {
        element.classList.toggle(
          "is-active",
          element.dataset.view ===
            view
        );
      }
    );

    const backButton =
      $("#backButton");

    backButton?.classList.toggle(
      "is-hidden",
      view === "home"
    );

    const titles = {
      home:
        "SeedStudio Posting",

      "register-basic":
        "配布実績を登録",

      "participant-manager":
        "ポスティング参加者",

      "flyer-manager":
        "チラシ管理",

      "register-map":
        "配布実績を登録",

      "register-result":
        "配布実績を登録",

      success:
        "登録完了",

      map:
        "配布状況",

      achievements:
        "みんなの成果",

      "monthly-report":
        "月間成果レポート",

      history:
        "配布履歴",

      "history-detail":
        "配布実績の詳細",

      "history-edit":
        "配布実績を修正",

      "history-delete":
        "配布実績を削除"
    };

    if ($("#pageTitle")) {
      $("#pageTitle").textContent =
        titles[view] ||
        "SeedStudio Posting";
    }

    if (view === "home") {
      renderHome();
    }

    if (view === "register-basic") {
      renderParticipantList();
    }

    if (
      view ===
      "participant-manager"
    ) {
      renderParticipantUI();
    }

    if (view === "flyer-manager") {
      renderFlyerManager();
    }

    if (view === "register-map") {
      window.setTimeout(
        initPostingMap,
        0
      );
    }

    if (
      view ===
      "register-result"
    ) {
      renderResultStep();
    }

    if (view === "success") {
      renderSuccess();
    }

    if (
      view ===
      "achievements"
    ) {
      renderAchievementParticipantSelect();
      renderAchievements();
    }

    if (
      view ===
      "monthly-report"
    ) {
      initializeMonthlyReportSelection();
    }

    if (view === "history") {
      renderHistory();
    }

    if (
      view ===
      "history-detail"
    ) {
      renderHistoryDetail();

      window.setTimeout(
        renderHistoryDetailMap,
        0
      );
    }

    if (
      view ===
      "history-edit"
    ) {
      renderHistoryEdit();

      window.setTimeout(
        initHistoryEditMap,
        0
      );
    }

    if (
      view ===
      "history-delete"
    ) {
      renderHistoryDelete();
    }

    if (view === "map") {
      window.setTimeout(
        renderMapStatus,
        0
      );
    }

    window.scrollTo(0, 0);
  }

  function goBack() {
    const fallback = {
      "register-basic":
        "home",

      "participant-manager":
        "register-basic",

      "flyer-manager":
        "home",

      "register-map":
        "register-basic",

      "register-result":
        "register-map",

      success:
        "home",

      map:
        "home",

      achievements:
        "home",

      "monthly-report":
        "home",

      history:
        "home",

      "history-detail":
        "history",

      "history-edit":
        "history-detail",

      "history-delete":
        "history-detail"
    };

    navigate(
      fallback[
        state.currentView
      ] ||
      "home"
    );
  }

  // ============================================================
  // Masters
  // ============================================================

  function postingStaffSelection() {
    const api=window.SeedStudioPostingStaffSelection;
    if(!api)throw new Error("POSTING_STAFF_SELECTION_MODULE_MISSING");
    return api;
  }
  function staffIdsFor(record){return postingStaffSelection().effectiveStaffIds(record);}
  function selectedCollaboratorIds(container){
    return $$(container+" input[type=checkbox]:checked").map(el=>el.value);
  }
  // Preserve member order when opening an existing record or syncing unchanged controls.
  function selectedStaffIds(lead, checkedIds, previousIds = []) {
    const selected = new Set(checkedIds.filter(id => id !== lead));
    return [lead, ...new Set([...previousIds.filter(id => selected.has(id)), ...selected])];
  }
  function limitStaffCollaborators(container, ids) {
    const full = ids.length >= 8;
    $$(container + " input[type=checkbox]").forEach(input => {
      input.disabled = full && !input.checked;
    });
  }
  function changeStaffLead(draft, select, container, render) {
    if (!draft) return;
    const lead = select.value;
    let ids;
    try {
      ids = postingStaffSelection().reassignLead(draft.staffId, lead,
        selectedCollaboratorIds(container));
    } catch (error) {
      select.value = draft.staffId;
      alert("参加職員は担当職員を含め8名まで選択できます。同行職員の選択を減らしてから担当職員を変更してください。");
      return;
    }
    draft.staffId = lead;
    draft.staffIds = ids;
    render();
  }
  function renderStaffCollaborators(){
    const box=$("#postingStaffCollaborators");if(!box||!state.draft)return;
    const lead=$("#staffSelect")?.value||state.draft.staffId;
    const selected=new Set(state.draft.staffIds||[state.draft.staffId]);
    const active=master.staff.filter(x=>x.active&&x.id!==lead);
    box.innerHTML=active.length?active.map(s=>`<label class="form-field"><input type="checkbox" value="${escapeHtml(s.id)}" ${selected.has(s.id)?"checked":""}> ${escapeHtml(s.name)}</label>`).join(""):"同行職員なし";
    limitStaffCollaborators("#postingStaffCollaborators", [...selected]);
  }
  function renderHistoryStaffCollaborators(){
    const box=$("#historyStaffCollaborators");if(!box||!state.editDraft)return;
    const lead=$("#historyEditStaff")?.value||state.editDraft.staffId;
    const selected=new Set(state.editDraft.staffIds||[state.editDraft.staffId]);
    const ids=new Set([...master.staff.filter(x=>x.active&&x.id!==lead).map(x=>x.id),...selected].filter(x=>x!==lead));
    box.innerHTML=[...ids].map(id=>`<label class="form-field"><input type="checkbox" value="${escapeHtml(id)}" ${selected.has(id)?"checked":""}> ${escapeHtml(names.staff(id))}</label>`).join("")||"同行職員なし";
    limitStaffCollaborators("#historyStaffCollaborators", [...selected]);
  }
  function staffNames(record){return staffIdsFor(record).map(names.staff).join("・");}

  function renderMasters() {
    const staffSelect =
      $("#staffSelect");

    const activeStaff =
      master.staff.filter(
        (item) =>
          item.active
      );

    if (staffSelect) {
      if (
        activeStaff.length
      ) {
        staffSelect.innerHTML =
          activeStaff
            .map(
              (item) =>
                `<option value="${escapeHtml(
                  item.id
                )}">${escapeHtml(
                  item.name
                )}</option>`
            )
            .join("");
      } else {
        staffSelect.innerHTML =
          `<option value="">${state.masterLoading
            ? "職員マスターを読み込み中..."
            : "担当職員を読み込めません"}</option>`;
      }
    }

    renderStaffCollaborators();
    const flyerSelect =
      $("#flyerSelect");

    const activeFlyers =
      master.flyers.filter(
        (item) =>
          item.active
      );

    if (flyerSelect) {
      if (
        activeFlyers.length
      ) {
        flyerSelect.innerHTML =
          activeFlyers
            .map(
              (item) =>
                `<option value="${escapeHtml(
                  item.id
                )}">${escapeHtml(
                  item.name
                )}</option>`
            )
            .join("");
      } else {
        flyerSelect.innerHTML =
          `<option value="">${state.masterLoading
            ? "チラシマスターを読み込み中..."
            : "チラシを読み込めません"}</option>`;
      }
    }

    renderRegisterFlyerChoices();
    renderParticipantUI();
  }

  // ============================================================
  // Home
  // ============================================================

  function renderHome() {
    const ym = currentYm();

    const records =
      dataRepository
        .loadActive()
        .filter(
          (record) =>
            (
              record.postingDate ||
              ""
            ).startsWith(ym)
        );

    const quantity =
      records.reduce(
        (total, record) =>
          total +
          Number(
            record.quantity ||
            0
          ),
        0
      );

    const steps =
      records.reduce(
        (total, record) =>
          total +
          (
            record.participants ||
            []
          ).reduce(
            (
              participantTotal,
              participant
            ) =>
              participantTotal +
              Number(
                participant.steps ||
                0
              ),
            0
          ),
        0
      );

    const participations =
      records.reduce(
        (total, record) =>
          total +
          (
            record.participants ||
            []
          ).length,
        0
      );

    if ($("#summaryMonth")) {
      $("#summaryMonth").textContent =
        `${Number(
          ym.slice(5, 7)
        )}月`;
    }

    if ($("#homeTotalQuantity")) {
      $("#homeTotalQuantity").textContent =
        `${formatNumber(
          quantity
        )}部`;
    }

    if ($("#homeTotalSteps")) {
      $("#homeTotalSteps").textContent =
        `${formatNumber(
          steps
        )}歩`;
    }

    if ($("#homeParticipationCount")) {
      $("#homeParticipationCount").textContent =
        `${formatNumber(
          participations
        )}回`;
    }
  }

  // ============================================================
  // Step 1
  // ============================================================

  function syncStep1() {
    if ($("#postingDate")) {
      state.draft.postingDate =
        $("#postingDate").value;
    }

    if ($("#staffSelect")) {
      state.draft.staffId =
        $("#staffSelect").value;
    }

    const lead=state.draft.staffId;
    state.draft.staffIds=selectedStaffIds(lead, selectedCollaboratorIds("#postingStaffCollaborators"), state.draft.staffIds);
    if (MULTI_FLYER_UI_ENABLED) {
      state.draft.flyerIds = registerFlyerUi?.getSelected() || [];
      state.draft.flyerId = state.draft.flyerIds[0] || "";
    } else if ($("#flyerSelect")) {
      state.draft.flyerId = $("#flyerSelect").value;
    }

    state.draft.participantIds = isStaffOnly(state.draft) ? [] :
      $$(
        "#participantList input:checked"
      ).map(
        (input) =>
          input.value
      );
  }

  function validateStep1() {
    syncStep1();

    try { postingStaffSelection().validateStaffSelection(state.draft,master.staff); }
    catch(error){alert("参加職員を確認してください："+(error.code||error.message));return false;}
    const participantOk = isStaffOnly(state.draft) ||
      state.draft.participantIds
        .length > 0;

    $("#participantError")
      ?.classList.toggle(
        "is-hidden",
        participantOk
      );

    if (
      !state.masterReady ||
      !state.draft.staffId ||
      (MULTI_FLYER_UI_ENABLED ? !state.draft.flyerIds?.length : !state.draft.flyerId)
    ) {
      alert(
        "担当職員またはチラシのマスターを読み込めません。画面を再読み込みしてください。"
      );

      return false;
    }

    return participantOk;
  }

  // ============================================================
  // Posting map
  // ============================================================

  function clearDraftMapGraphics() {
    state.postingMarkers.forEach(
      (marker) =>
        marker.setMap(null)
    );

    state.postingMarkers = [];

    if (state.postingPolygon) {
      state.postingPolygon.setMap(
        null
      );

      state.postingPolygon = null;
    }

    const confirmButton =
      $("#confirmMapButton");

    if (confirmButton) {
      confirmButton.disabled = true;
    }

    $("#overlapWarning")
      ?.classList.add(
        "is-hidden"
      );
  }

  function drawDraftPolygon() {
    if (
      !state.postingMap ||
      !window.google?.maps
    ) {
      return;
    }

    state.postingMarkers.forEach(
      (marker) =>
        marker.setMap(null)
    );

    state.postingMarkers = [];

    if (state.postingPolygon) {
      state.postingPolygon.setMap(
        null
      );
    }

    const path =
      toLatLngPath(
        state.mapPoints
      );

    if (path.length >= 2) {
      state.postingPolygon =
        new google.maps.Polygon({
          paths: path,
          strokeColor: "#2F6D4F",
          strokeOpacity: 1,
          strokeWeight: 3,
          fillColor: "#2F6D4F",
          fillOpacity:
            path.length >= 3
              ? 0.22
              : 0.08,
          map: state.postingMap,
          clickable: false
        });
    } else {
      state.postingPolygon =
        null;
    }

    path.forEach(
      (position, index) => {
        const marker =
          new google.maps.Marker({
            position,
            map:
              state.postingMap,

            label: {
              text: String(
                index + 1
              ),
              color: "#ffffff",
              fontWeight: "700"
            },

            title:
              `頂点 ${index + 1}`
          });

        state.postingMarkers.push(
          marker
        );
      }
    );

    if ($("#confirmMapButton")) {
      $("#confirmMapButton").disabled =
        state.mapPoints.length <
        3;
    }

    updateOverlapWarning();
  }

  function renderPostingHistoryPolygons() {
    state.postingHistoryPolygons.forEach(
      (polygon) =>
        polygon.setMap(null)
    );

    state.postingHistoryPolygons = [];

    if (
      !state.postingMap ||
      !window.google?.maps
    ) {
      return;
    }

    getGeoRecords().forEach(
      (record, index) => {
        const opacity =
          Math.max(
            0.08,
            0.18 -
              index * 0.01
          );

        const polygon =
          new google.maps.Polygon({
            paths:
              toLatLngPath(
                record.area.coordinates
              ),

            strokeColor:
              "#6F7F72",

            strokeOpacity:
              0.55,

            strokeWeight:
              2,

            fillColor:
              "#8BA294",

            fillOpacity:
              opacity,

            map:
              state.postingMap,

            clickable:
              false
          });

        state.postingHistoryPolygons.push(
          polygon
        );
      }
    );
  }

  async function initPostingMap() {
    const statusId =
      "#postingMapStatus";

    try {
      setMapStatus(
        statusId,
        "Google Mapsを読み込み中…"
      );

      await loadGoogleMaps();

      if (!state.postingMap) {
        state.postingMap =
          new google.maps.Map(
            $("#postingGoogleMap"),
            {
              center:
                DEFAULT_CENTER,

              zoom:
                DEFAULT_ZOOM,

              mapTypeControl:
                false,

              streetViewControl:
                false,

              fullscreenControl:
                false,

              clickableIcons:
                false,

              gestureHandling:
                "greedy"
            }
          );

        state.postingMap.addListener(
          "click",
          (event) => {
            state.mapPoints.push([
              event.latLng.lng(),
              event.latLng.lat()
            ]);

            drawDraftPolygon();
          }
        );
      }

      renderPostingHistoryPolygons();
      drawDraftPolygon();

      hideMapStatus(statusId);

      if (!state.mapPoints.length) {
        locateCurrentPosition(false);
      } else {
        fitMapToCoordinates(
          state.postingMap,
          state.mapPoints
        );
      }

      window.setTimeout(
        () =>
          google.maps.event.trigger(
            state.postingMap,
            "resize"
          ),
        50
      );
    } catch (error) {
      console.error(
        "Posting map error.",
        error
      );

      setMapStatus(
        statusId,
        "Google Mapsを表示できませんでした。",
        true
      );

      if ($("#confirmMapButton")) {
        $("#confirmMapButton").disabled =
          true;
      }
    }
  }

  function locateCurrentPosition(
    showError = true
  ) {
    if (
      !navigator.geolocation ||
      !state.postingMap
    ) {
      if (showError) {
        alert(
          "この端末では現在地を取得できません。"
        );
      }

      return;
    }

    const button =
      $("#locateButton");

    if (button) {
      button.disabled = true;
      button.textContent =
        "取得中…";
    }

    navigator.geolocation
      .getCurrentPosition(
        (position) => {
          state.postingMap.setCenter({
            lat:
              position.coords.latitude,

            lng:
              position.coords.longitude
          });

          state.postingMap.setZoom(
            17
          );

          if (button) {
            button.disabled = false;
            button.textContent =
              "◎ 現在地へ";
          }
        },

        () => {
          if (button) {
            button.disabled = false;
            button.textContent =
              "◎ 現在地へ";
          }

          if (showError) {
            alert(
              "現在地を取得できませんでした。位置情報の許可を確認してください。"
            );
          }
        },

        {
          enableHighAccuracy:
            true,

          timeout: 8000,

          maximumAge:
            60000
        }
      );
  }

  // ============================================================
  // Polygon overlap
  // ============================================================

  function pointInPolygon(
    point,
    polygon
  ) {
    const [x, y] = point;

    let inside = false;

    for (
      let i = 0,
        j = polygon.length - 1;
      i < polygon.length;
      j = i++
    ) {
      const [xi, yi] =
        polygon[i];

      const [xj, yj] =
        polygon[j];

      const intersects =
        (
          (yi > y) !==
          (yj > y)
        ) &&
        (
          x <
          ((xj - xi) *
            (y - yi)) /
            (
              (yj - yi) ||
              Number.EPSILON
            ) +
            xi
        );

      if (intersects) {
        inside = !inside;
      }
    }

    return inside;
  }

  function orientation(a, b, c) {
    const value =
      (b[1] - a[1]) *
        (c[0] - b[0]) -
      (b[0] - a[0]) *
        (c[1] - b[1]);

    if (
      Math.abs(value) <
      1e-12
    ) {
      return 0;
    }

    return value > 0
      ? 1
      : 2;
  }

  function segmentsIntersect(
    p1,
    q1,
    p2,
    q2
  ) {
    const o1 =
      orientation(
        p1,
        q1,
        p2
      );

    const o2 =
      orientation(
        p1,
        q1,
        q2
      );

    const o3 =
      orientation(
        p2,
        q2,
        p1
      );

    const o4 =
      orientation(
        p2,
        q2,
        q1
      );

    return (
      o1 !== o2 &&
      o3 !== o4
    );
  }

  function polygonsOverlap(a, b) {
    if (
      a.some(
        (point) =>
          pointInPolygon(
            point,
            b
          )
      ) ||
      b.some(
        (point) =>
          pointInPolygon(
            point,
            a
          )
      )
    ) {
      return true;
    }

    for (
      let i = 0;
      i < a.length;
      i++
    ) {
      const a1 = a[i];

      const a2 =
        a[
          (i + 1) %
            a.length
        ];

      for (
        let j = 0;
        j < b.length;
        j++
      ) {
        const b1 = b[j];

        const b2 =
          b[
            (j + 1) %
              b.length
          ];

        if (
          segmentsIntersect(
            a1,
            a2,
            b1,
            b2
          )
        ) {
          return true;
        }
      }
    }

    return false;
  }

  function updateOverlapWarning() {
    const warning =
      $("#overlapWarning");

    if (!warning) {
      return;
    }

    if (
      state.mapPoints.length <
      3
    ) {
      warning.classList.add(
        "is-hidden"
      );
      return;
    }

    const overlapped =
      getGeoRecords().find(
        (record) =>
          polygonsOverlap(
            state.mapPoints,
            record.area.coordinates
          )
      );

    if (overlapped) {
      warning.innerHTML =
        `⚠ この範囲は過去の配布履歴と重なっています` +
        `<br>` +
        `<small>` +
        `${escapeHtml(
          overlapped.postingDate
        )}・` +
        `${formatNumber(
          overlapped.quantity
        )}部` +
        `</small>`;

      warning.classList.remove(
        "is-hidden"
      );
    } else {
      warning.classList.add(
        "is-hidden"
      );
    }
  }

  // ============================================================
  // Step 3
  // ============================================================

  function renderResultStep() {
    $("#staffStepsField")?.classList.toggle("is-hidden", !isStaffOnly(state.draft));
    if ($("#staffStepsInput")) $("#staffStepsInput").value = state.draft.staffSteps ?? "";
    const participantSteps =
      $("#participantSteps");

    if (!participantSteps) {
      return;
    }

    participantSteps.innerHTML =
      state.draft.participantIds
        .map(
          (id) => `
            <div class="participant-step-card">
              <strong>
                ${escapeHtml(
                  names.participant(id)
                )}
              </strong>

              <div class="number-input">
                <input
                  class="input js-step-input"
                  type="number"
                  min="1"
                  inputmode="numeric"
                  placeholder="歩数"
                  data-id="${escapeHtml(
                    id
                  )}"
                  value="${
                    state.draft
                      .participantSteps[
                        id
                      ] ||
                    ""
                  }"
                >

                <span>
                  歩
                </span>
              </div>
            </div>
          `
        )
        .join("");

    $$(".js-step-input").forEach(
      (input) => {
        input.addEventListener(
          "input",
          () => {
            state.draft
              .participantSteps[
                input.dataset.id
              ] =
              Number(
                input.value ||
                0
              );

            renderConfirm();
          }
        );
      }
    );

    if ($("#quantityInput")) {
      $("#quantityInput").value =
        state.draft.quantity ||
        "";
    }

    renderQuantityFlyerPreview();
    renderConfirm();
  }

  function renderQuantityFlyerPreview() {
    const target = $("#quantityFlyerPreview");
    if (!target) return;
    const ids = flyerIdsForDisplay(state.draft);
    const raw = $("#quantityInput")?.value || "";
    const quantity = Number(raw);
    if (!raw || !Number.isSafeInteger(quantity) || quantity <= 0) {
      target.textContent = "1種類あたりの配布枚数を入力すると、チラシ別枚数と全種類の合計が表示されます。";
      return;
    }
    if (!ids.length) {
      target.textContent = "配布するチラシを選択してください。";
      return;
    }
    target.innerHTML = `<h3>チラシ別の配布枚数</h3>` +
      ids.map(id => `<div class="confirm-row"><span>${escapeHtml(names.flyer(id))}</span><b>${formatNumber(quantity)}枚</b></div>`).join("") +
      `<div class="confirm-row"><strong>全種類の合計</strong><b>${formatNumber(quantity * ids.length)}枚</b></div>` +
      `<small>1回の活動の共通配布枚数は${formatNumber(quantity)}枚。選択した${ids.length}種類にそれぞれ同じ枚数を計上します。</small>`;
  }

  function renderConfirm() {
    if (isStaffOnly(state.draft)) {
      try {state.draft.staffSteps = staffStepsValue("#staffStepsInput");} catch (_) {}
    }
    if ($("#quantityInput")) {
      state.draft.quantity =
        Number(
          $("#quantityInput").value ||
          0
        );
    }

    const steps = isStaffOnly(state.draft) ? `職員のみ（利用者0名）・職員歩数 ${state.draft.staffSteps === null ? "未測定" : formatNumber(state.draft.staffSteps) + "歩"}` :
      state.draft.participantIds
        .map(
          (id) =>
            `${escapeHtml(
              names.participant(id)
            )} ` +
            `${formatNumber(
              state.draft
                .participantSteps[
                  id
                ] ||
              0
            )}歩`
        )
        .join("<br>");

    const confirmContent =
      $("#confirmContent");

    if (confirmContent) {
      confirmContent.innerHTML =
        `
          <div class="confirm-row">
            <span>配布日</span>
            <b>
              ${escapeHtml(
                state.draft.postingDate
              )}
            </b>
          </div>

          <div class="confirm-row">
            <span>担当職員</span>
            <b>
              ${escapeHtml(
                staffNames(state.draft)
              )}
            </b>
          </div>

          <div class="confirm-row">
            <span>参加利用者</span>
            <b>
              ${
                state.draft
                  .participantIds
                  .map(
                    (id) =>
                      escapeHtml(
                        names.participant(
                          id
                        )
                      )
                  )
                  .join("・")
              }
            </b>
          </div>

          <div class="confirm-row">
            <span>チラシ</span>
            <b>
              ${flyerNamesHtml(state.draft)}
            </b>
          </div>

          <div class="confirm-row">
            <span>1種類あたりの配布枚数</span>
            <b>
              ${formatNumber(
                state.draft.quantity
              )}枚
            </b>
          </div>

          <div class="confirm-row">
            <span>歩数</span>
            <b>
              ${steps}
            </b>
          </div>
        `;
    }

    window.setTimeout(
      renderConfirmMapPreview,
      0
    );
  }

  async function renderConfirmMapPreview() {
    if (
      !state.draft.area
        ?.coordinates
        ?.length
    ) {
      return;
    }

    try {
      await loadGoogleMaps();

      if (!state.confirmMap) {
        state.confirmMap =
          new google.maps.Map(
            $("#confirmGoogleMap"),
            {
              center:
                DEFAULT_CENTER,

              zoom:
                DEFAULT_ZOOM,

              disableDefaultUI:
                true,

              gestureHandling:
                "none",

              clickableIcons:
                false
            }
          );
      }

      if (state.confirmPolygon) {
        state.confirmPolygon.setMap(
          null
        );
      }

      state.confirmPolygon =
        new google.maps.Polygon({
          paths:
            toLatLngPath(
              state.draft.area
                .coordinates
            ),

          strokeColor:
            "#2F6D4F",

          strokeOpacity:
            1,

          strokeWeight:
            2,

          fillColor:
            "#2F6D4F",

          fillOpacity:
            0.22,

          map:
            state.confirmMap,

          clickable:
            false
        });

      fitMapToCoordinates(
        state.confirmMap,
        state.draft.area.coordinates
      );

      window.setTimeout(
        () =>
          google.maps.event.trigger(
            state.confirmMap,
            "resize"
          ),
        50
      );
    } catch (error) {
      console.error(
        "Confirm map error.",
        error
      );
    }
  }

  // ============================================================
  // Save
  // ============================================================

  async function saveRecord() {
    const saveButton =
      $("#saveRecordButton");

    if (
      !saveButton ||
      saveButton.disabled
    ) {
      return;
    }

    saveButton.disabled = true;
    saveButton.textContent =
      "保存しています…";

    state.draft.quantity =
      Number(
        $("#quantityInput")?.value ||
        0
      );

    const validQuantity =
      state.draft.quantity > 0;

    const validSteps =
      state.draft.participantIds
        .every(
          (id) =>
            Number(
              state.draft
                .participantSteps[
                  id
                ] ||
              0
            ) > 0
        );

    if (
      !validQuantity ||
      !validSteps
    ) {
      alert(
        "配布部数と参加した人全員の歩数を入力してください。"
      );

      saveButton.disabled = false;
      saveButton.textContent =
        "この内容で登録する";

      return;
    }

    if (MULTI_FLYER_UI_ENABLED && !state.draft.flyerIds?.length) {
      alert("配布したチラシを1種類以上選択してください。");
      saveButton.disabled = false;
      saveButton.textContent = "この内容で登録する";
      return;
    }

    const flyerSelection = MULTI_FLYER_UI_ENABLED
      ? flyerUiFactory().getSaveFields(state.draft.flyerIds)
      : {flyerId:state.draft.flyerId};

    let activityFields = {};
    if (isStaffOnly(state.draft)) {
      let staffSteps;
      try {
        staffSteps = staffStepsValue("#staffStepsInput");
      } catch (error) {
        alert("職員歩数は空欄（未測定）または0以上の整数で入力してください。入力内容は保持しています。");
        saveButton.disabled = false; saveButton.textContent = "この内容で登録する"; return;
      }
      try {
        const draft = state.draft;
        const actorUid = draft.createdByUid;
        const staffId = draft.staffId;
        const unchanged = () => state.draft === draft && isStaffOnly(draft) &&
          draft.staffId === staffId && draft.createdByUid === actorUid &&
          state.authState.user?.uid === actorUid;
        if (!actorUid || !staffId || !unchanged()) throw new Error("POSTING_IDENTITY_MISMATCH");
        // Re-read permission; do not trust the mode captured on step 1.
        const access = await window.SeedStudioFirestore.getPostingRegistrationAccess();
        if (!unchanged() || access.uid !== actorUid ||
            (!access.delegated && access.staffId !== staffId)) throw new Error("POSTING_IDENTITY_MISMATCH");
        const candidate = {staffId, ...(access.delegated ? {registrationMode:"delegated"} : {})};
        const identity = await window.SeedStudioFirestore.assertPostingRegistration(candidate);
        if (!unchanged() || identity.uid !== actorUid ||
            identity.staffId !== staffId || identity.delegated !== access.delegated) {
          throw new Error("POSTING_IDENTITY_MISMATCH");
        }
        activityFields = {activityType:"staffOnly", staffSteps, createdByUid:identity.uid,
          ...(identity.delegated ? {registrationMode:"delegated"} : {})};
      } catch (error) {
        const code = error?.code || error?.message;
        const message = {
          POSTING_IDENTITY_REQUIRED:"Googleログイン状態を確認してください。",
          "Authentication required.":"Googleログイン状態を確認してください。",
          POSTING_PERMISSION_REQUIRED:"このアカウントの登録権限を確認してください。",
          "Posting permission required.":"このアカウントの登録権限を確認してください。",
          POSTING_DELEGATION_DENIED:"代理登録の権限を確認できません。管理者へ確認してください。",
          POSTING_DELEGATION_TARGET_INACTIVE:"選択した担当職員が無効、または見つかりません。担当職員を確認してください。",
          POSTING_IDENTITY_MISMATCH:"ログイン中の本人・担当職員・登録権限の状態を確認してください。",
          POSTING_REGISTRATION_MODE_INVALID:"活動区分と登録権限を確認してください。"
        }[code] || "登録権限を再確認できませんでした。通信状態とGoogleログイン状態を確認してください。";
        alert(message + "入力内容は保持しています。");
        saveButton.disabled = false; saveButton.textContent = "この内容で登録する"; return;
      }
    }
    const record = {
      ...activityFields,
      id:
        "P-" +
        Date.now(),

      postingDate:
        state.draft.postingDate,

      staffId:
        state.draft.staffId,
      staffIds: staffIdsFor(state.draft),

      ...flyerSelection,

      quantity:
        state.draft.quantity,

      participants:
        state.draft.participantIds
          .map(
            (id) => ({
              participantId:
                id,

              steps:
                Number(
                  state.draft
                    .participantSteps[
                      id
                    ]
                )
            })
          ),

      area:
        state.draft.area,

      createdAt:
        new Date().toISOString()
    };

    try {
      const result =
        await dataRepository.add(
          record
        );

      result.record.storageMode =
        result.mode;

      state.lastSavedRecord =
        result.record;

      navigate("success");
    } catch (error) {
      console.error(
        "Save failed.",
        error
      );

      if (
        error.message ===
        "LOGIN_REQUIRED"
      ) {
        alert(
          "Googleログインが必要です。"
        );
      } else {
        alert(
          "保存中にエラーが発生しました。"
        );
      }
    }

    saveButton.disabled = false;
    saveButton.textContent =
      "この内容で登録する";
  }

  // ============================================================
  // Success
  // ============================================================

  function renderSuccess() {
    const record =
      state.lastSavedRecord;

    if (!record) {
      return;
    }

    if ($("#successQuantity")) {
      $("#successQuantity").textContent =
        `${formatNumber(
          record.quantity
        )}部（計${formatNumber(window.SeedStudioPostingRecordModel.getTotalFlyerQuantity(record))}枚）`;
    }

    const flyerBreakdown = $("#successFlyerBreakdown");
    if (flyerBreakdown) {
      const ids = flyerIdsForDisplay(record);
      const quantity = Number(record.quantity || 0);
      flyerBreakdown.innerHTML = ids.length
        ? '<h3>チラシ別の配布枚数</h3>' +
          ids.map(id =>
            '<div class="confirm-row"><span>' +
            escapeHtml(names.flyer(id)) +
            '</span><b>' + formatNumber(quantity) + '枚</b></div>'
          ).join("") +
          '<div class="confirm-row"><strong>全種類の合計</strong><b>' +
          formatNumber(window.SeedStudioPostingRecordModel.getTotalFlyerQuantity(record)) +
          '枚</b></div>' +
          '<p class="help">1種類あたり' + formatNumber(quantity) +
          '枚を、選択した' + ids.length + '種類にそれぞれ計上しました。</p>'
        : "";
    }

    const savedAt =
      new Date(
        record.createdAt
      );

    const savedAtText =
      Number.isNaN(
        savedAt.getTime()
      )
        ? ""
        : savedAt.toLocaleString(
            "ja-JP",
            {
              year: "numeric",
              month: "numeric",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit"
            }
          );

    if ($("#successMeta")) {
      $("#successMeta").innerHTML =
        `
          <div class="confirm-row">
            <span>保存状態</span>
            <b>${record.storageMode === "firestore" ? "✓ 共有保存済み" : record.storageMode === "review" ? "要確認（共有保存を確認できません）" : "未同期（この端末に一時保存）"}</b>
          </div>

          <div class="confirm-row">
            <span>保存先</span>
            <b>
              ${
                record.storageMode ===
                "firestore"
                  ? "Firestore（共有）"
                  : "この端末（一時保存・同期待ち）"
              }
            </b>
          </div>

          <div class="confirm-row">
            <span>配布日</span>
            <b>
              ${escapeHtml(
                record.postingDate
              )}
            </b>
          </div>

          <div class="confirm-row">
            <span>担当職員</span>
            <b>
              ${escapeHtml(
                staffNames(record)
              )}
            </b>
          </div>

          <div class="confirm-row">
            <span>チラシ</span>
            <b>
              ${flyerNamesHtml(record)}
            </b>
          </div>

          <div class="confirm-row">
            <span>保存日時</span>
            <b>
              ${escapeHtml(
                savedAtText
              )}
            </b>
          </div>
        `;
    }

    if ($("#successParticipants")) {
      $("#successParticipants").innerHTML =
        (
          record.participants ||
          []
        )
          .map(
            (participant) =>
              `
                <div class="participant-result">
                  ${escapeHtml(
                    names.participant(
                      participant.participantId
                    )
                  )}

                  <b>
                    🚶
                    ${formatNumber(
                      participant.steps
                    )}歩
                  </b>
                </div>
              `
          )
          .join("");
    }
  }

  // ============================================================
  // History
  // ============================================================

  function renderFlyerStats() {
    const target = $("#postingFlyerStats");
    if (!target) return;
    try {
      const stats = window.SeedStudioPostingRecordModel.aggregateFlyerStats(dataRepository.loadActive());
      target.innerHTML = `<p>活動 ${formatNumber(stats.activityCount)}回 ／ 配布先共通 ${formatNumber(stats.activityQuantity)}部 ／ チラシ総枚数 ${formatNumber(stats.totalFlyerQuantity)}枚</p>` +
        Object.entries(stats.byFlyer).map(([id, count]) => `<div>${escapeHtml(names.flyer(id))}：${formatNumber(count)}枚</div>`).join("");
    } catch (error) { target.textContent = "集計できない実績があります。履歴を確認してください。"; }
  }

  function renderHistory() {
    renderFlyerStats();
    const records =
      dataRepository
        .loadActive()
        .sort(
          (a, b) =>
            (b.postingDate || "")
              .localeCompare(
                a.postingDate || ""
              )
        );

    $("#historyEmpty")
      ?.classList.toggle(
        "is-hidden",
        records.length > 0
      );

    if ($("#historyList")) {
      $("#historyList").innerHTML =
        records
          .map(
            (record) => `
              <button
                class="history-item history-item--button js-history-detail"
                type="button"
                data-posting-id="${escapeHtml(
                  record.id
                )}"
              >
                <span class="history-item__main">
                  <b>
                    ${escapeHtml(
                      record.postingDate
                    )}
                    　
                    ${formatNumber(
                      record.quantity
                    )}部
                  </b>

                  <small>
                    ${escapeHtml(
                      staffNames(record)
                    )}
                    <br>

                    ${
                      (
                        record.participants ||
                        []
                      )
                        .map(
                          (participant) =>
                            escapeHtml(
                              names.participant(
                                participant
                                  .participantId
                              )
                            )
                        )
                        .join("・")
                    }

                    <br>

                    ${flyerNamesHtml(record)}
                  </small>
                </span>

                <span
                  class="history-item__chevron"
                  aria-hidden="true"
                >
                  ›
                </span>
              </button>
            `
          )
          .join("");
    }
  }


  function selectedHistoryRecord() {
    const id =
      state.selectedHistoryRecordId;

    if (!id) {
      return null;
    }

    return (
      dataRepository
        .loadActive()
        .find(
          (record) =>
            record.id === id
        ) ||
      null
    );
  }


  function formatRecordTimestamp(
    value
  ) {
    if (!value) {
      return "—";
    }

    const date =
      value?.toDate
        ? value.toDate()
        : new Date(value);

    if (
      Number.isNaN(
        date.getTime()
      )
    ) {
      return "—";
    }

    return date.toLocaleString(
      "ja-JP",
      {
        year:
          "numeric",

        month:
          "numeric",

        day:
          "numeric",

        hour:
          "2-digit",

        minute:
          "2-digit"
      }
    );
  }


  function renderHistoryDetail() {
    const record =
      selectedHistoryRecord();

    const empty =
      $("#historyDetailEmpty");

    const content =
      $("#historyDetailContent");

    if (
      !empty ||
      !content
    ) {
      return;
    }

    if (!record) {
      empty.classList.remove(
        "is-hidden"
      );

      content.classList.add(
        "is-hidden"
      );

      return;
    }

    empty.classList.add(
      "is-hidden"
    );

    content.classList.remove(
      "is-hidden"
    );

    const model =
      window
        .SeedStudioPostingRecordModel;

    const version =
      model
        ?.getVersion(
          record
        ) ||
      1;

    const legacy =
      model
        ?.isLegacy(
          record
        ) === true;

    if (
      $("#historyDetailDate")
    ) {
      $("#historyDetailDate")
        .textContent =
          record.postingDate ||
          "—";
    }

    if (
      $("#historyDetailQuantity")
    ) {
      $("#historyDetailQuantity")
        .textContent =
          `${formatNumber(
            record.quantity
          )}部`;
    }

    if (
      $("#historyDetailStaff")
    ) {
      $("#historyDetailStaff")
        .textContent =
          staffNames(record);
    }

    if (
      $("#historyDetailFlyer")
    ) {
      $("#historyDetailFlyer")
        .textContent =
          flyerNamesText(record);
    }

    if (
      $("#historyDetailParticipants")
    ) {
      $("#historyDetailParticipants")
        .innerHTML =
          (
            record.participants ||
            []
          )
            .map(
              (participant) => `
                <div class="history-detail-participant">
                  <span>
                    ${escapeHtml(
                      names.participant(
                        participant
                          .participantId
                      )
                    )}
                  </span>

                  <b>
                    ${formatNumber(
                      participant.steps
                    )}歩
                  </b>
                </div>
              `
            )
            .join("");
    }

    if (
      $("#historyDetailRecordId")
    ) {
      $("#historyDetailRecordId")
        .textContent =
          record.id ||
          "—";
    }

    if (
      $("#historyDetailVersion")
    ) {
      $("#historyDetailVersion")
        .textContent =
          legacy
            ? `v${version}（旧形式）`
            : `v${version}`;
    }

    if (
      $("#historyDetailCreatedAt")
    ) {
      $("#historyDetailCreatedAt")
        .textContent =
          formatRecordTimestamp(
            record.createdAt
          );
    }

    if (isStaffOnly(record) && $("#historyDetailParticipants")) {
      $("#historyDetailParticipants").textContent = `職員のみ活動（利用者0名）・職員歩数 ${record.staffSteps === null ? "未測定" : formatNumber(record.staffSteps) + "歩"}`;
    }
    const mayEdit = state.authState.authorized && (!isStaffOnly(record) ||
      state.authState.staff?.role === "admin" ||
      (record.registrationMode !== "delegated" && record.createdByUid === state.authState.user?.uid));
    const editButton =
      $("#historyDetailEditButton");

    if (editButton) {
      editButton.disabled = !mayEdit;

      editButton.classList.toggle(
        "is-hidden",
        !mayEdit
      );
    }

    const deleteButton =
      $("#historyDetailDeleteButton");

    const isAdmin =
      state.authState
        ?.staff
        ?.role ===
      "admin";

    if (deleteButton) {
      deleteButton.disabled =
        !isAdmin;

      deleteButton.classList.toggle(
        "is-hidden",
        !isAdmin
      );
    }

    renderHistoryChangeLogs(
      record.id
    );
  }


  function historyChangeFieldLabel(
    key
  ) {
    const labels = {
      activityType:"活動区分", staffSteps:"職員歩数",
      postingDate:
        "配布日",

      staffId:
        "担当職員",
      staffIds:"参加職員",

      flyerIds: "チラシ一覧",
      flyerId:
        "チラシ",

      quantity:
        "配布部数",

      participants:
        "参加者・歩数",

      area:
        "配布範囲"
    };

    return labels[key] || key;
  }


  function historyChangeValue(
    key,
    value
  ) {
    if (key === "staffSteps") return value === null ? "未測定" : value === undefined ? "—" : `${formatNumber(value)}歩`;
    if (key === "activityType") return value === "staffOnly" ? "職員のみ活動" : "通常活動";
    if (key === "staffId") {
      return names.staff(value);
    }
    if (key === "staffIds") return Array.isArray(value)?value.map(names.staff).join("・"):"—";

    if (key === "flyerIds") return (value || []).map(names.flyer).join("・");
    if (key === "flyerId") {
      return names.flyer(
        value
      );
    }

    if (key === "quantity") {
      return `${formatNumber(
        value
      )}部`;
    }

    if (key === "participants") {
      return (
        Array.isArray(value)
          ? value
              .map(
                (participant) =>
                  `${names.participant(
                    participant
                      .participantId
                  )} ${formatNumber(
                    participant
                      .steps
                  )}歩`
              )
              .join("・")
          : "—"
      );
    }

    if (key === "area") {
      const count =
        value?.coordinates
          ?.length ||
        0;

      return count
        ? `${count}点の範囲`
        : "範囲なし";
    }

    return String(
      value ??
      "—"
    );
  }


  function historyLogChanges(
    log
  ) {
    const before = { ...(log?.before || {}) };
    const after = { ...(log?.after || {}) };
    if (before.staffId && !Object.hasOwn(before, "staffIds")) before.staffIds = [before.staffId];
    if (after.staffId && !Object.hasOwn(after, "staffIds")) after.staffIds = [after.staffId];

    const keys = [
      "activityType", "staffSteps",
      "postingDate",
      "staffId",
      "staffIds",
      "flyerId",
      "flyerIds",
      "quantity",
      "participants",
      "area"
    ];

    return keys
      .filter(
        (key) =>
          JSON.stringify(
            before[key]
          ) !==
          JSON.stringify(
            after[key]
          )
      )
      .map(
        (key) => ({
          key,

          label:
            historyChangeFieldLabel(
              key
            ),

          before:
            historyChangeValue(
              key,
              before[key]
            ),

          after:
            historyChangeValue(
              key,
              after[key]
            )
        })
      );
  }


  async function renderHistoryChangeLogs(
    postingId
  ) {
    const list =
      $("#historyChangeLogList");

    const loading =
      $("#historyChangeLogLoading");

    const empty =
      $("#historyChangeLogEmpty");

    const error =
      $("#historyChangeLogError");

    if (
      !list ||
      !postingId
    ) {
      return;
    }

    const token =
      ++state
        .historyLogLoadToken;

    list.innerHTML = "";

    loading?.classList.remove(
      "is-hidden"
    );

    empty?.classList.add(
      "is-hidden"
    );

    error?.classList.add(
      "is-hidden"
    );

    try {
      const logs =
        await window
          .SeedStudioFirestore
          .listPostingRecordChangeLogs(
            postingId
          );

      if (
        token !==
        state.historyLogLoadToken ||
        state.selectedHistoryRecordId !==
          postingId
      ) {
        return;
      }

      loading?.classList.add(
        "is-hidden"
      );

      if (!logs.length) {
        empty?.classList.remove(
          "is-hidden"
        );

        return;
      }

      list.innerHTML =
        logs
          .map(
            (log) => {
              const changes =
                historyLogChanges(
                  log
                );

              const actionLabel =
                log.action ===
                "delete"
                  ? "削除"
                  : "修正";

              const actor =
                log.actorEmail ||
                log.actorUid ||
                "—";

              const reason =
                String(
                  log.reason ||
                  ""
                ).trim();

              return `
                <article class="posting-change-log">
                  <div class="posting-change-log__header">
                    <span
                      class="posting-change-log__action ${
                        log.action ===
                        "delete"
                          ? "is-delete"
                          : ""
                      }"
                    >
                      ${escapeHtml(
                        actionLabel
                      )}
                    </span>

                    <b>
                      v${formatNumber(
                        log.versionBefore
                      )}
                      →
                      v${formatNumber(
                        log.versionAfter
                      )}
                    </b>
                  </div>

                  <small class="posting-change-log__meta">
                    ${escapeHtml(
                      formatRecordTimestamp(
                        log.changedAt
                      )
                    )}
                    <br>
                    ${escapeHtml(
                      actor
                    )}
                  </small>

                  ${
                    changes.length
                      ? `
                        <div class="posting-change-log__changes">
                          ${
                            changes
                              .map(
                                (change) => `
                                  <div>
                                    <strong>
                                      ${escapeHtml(
                                        change.label
                                      )}
                                    </strong>

                                    <span>
                                      ${escapeHtml(
                                        change.before
                                      )}
                                      →
                                      ${escapeHtml(
                                        change.after
                                      )}
                                    </span>
                                  </div>
                                `
                              )
                              .join("")
                          }
                        </div>
                      `
                      : ""
                  }

                  ${
                    reason
                      ? `
                        <p class="posting-change-log__reason">
                          理由：
                          ${escapeHtml(
                            reason
                          )}
                        </p>
                      `
                      : ""
                  }
                </article>
              `;
            }
          )
          .join("");

    } catch (loadError) {
      console.error(
        "Posting change log load failed.",
        loadError
      );

      if (
        token !==
        state.historyLogLoadToken
      ) {
        return;
      }

      loading?.classList.add(
        "is-hidden"
      );

      error?.classList.remove(
        "is-hidden"
      );
    }
  }


  function beginHistoryDelete() {
    const record =
      selectedHistoryRecord();

    if (!record) {
      alert(
        "削除する配布実績を読み込めません。"
      );

      return;
    }

    if (
      state.authState
        ?.staff
        ?.role !==
      "admin"
    ) {
      alert(
        "配布実績の削除は管理者のみ実行できます。"
      );

      return;
    }

    if (!navigator.onLine) {
      alert(
        "配布実績の削除はオンライン時のみ利用できます。"
      );

      return;
    }

    const model =
      window
        .SeedStudioPostingRecordModel;

    state.deleteDraft = {
      postingId:
        record.id,

      expectedVersion:
        model
          ?.getVersion(
            record
          ) ||
        1
    };

    navigate(
      "history-delete"
    );
  }


  function renderHistoryDelete() {
    const record =
      selectedHistoryRecord();

    if (
      !record ||
      !state.deleteDraft ||
      state.deleteDraft
        .postingId !==
        record.id ||
      state.authState
        ?.staff
        ?.role !==
        "admin"
    ) {
      navigate(
        "history-detail"
      );

      return;
    }

    if (
      $("#historyDeleteSummary")
    ) {
      $(
        "#historyDeleteSummary"
      ).innerHTML =
        `
          <div class="confirm-row">
            <span>配布日</span>
            <b>
              ${escapeHtml(
                record.postingDate
              )}
            </b>
          </div>

          <div class="confirm-row">
            <span>配布部数</span>
            <b>
              ${formatNumber(
                record.quantity
              )}部
            </b>
          </div>

          <div class="confirm-row">
            <span>担当職員</span>
            <b>
              ${escapeHtml(
                staffNames(record)
              )}
            </b>
          </div>

          <div class="confirm-row">
            <span>データ版</span>
            <b>
              v${state.deleteDraft
                .expectedVersion}
            </b>
          </div>
        `;
    }

    if (
      $("#historyDeleteReason")
    ) {
      $("#historyDeleteReason")
        .value =
          "";
    }

    if (
      $("#historyDeleteComment")
    ) {
      $("#historyDeleteComment")
        .value =
          "";
    }
  }


  async function saveHistoryDelete() {
    const button =
      $("#historyDeleteConfirmButton");

    const record =
      selectedHistoryRecord();

    if (
      !button ||
      button.disabled ||
      !record ||
      !state.deleteDraft
    ) {
      return;
    }

    if (
      state.authState
        ?.staff
        ?.role !==
      "admin"
    ) {
      alert(
        "配布実績の削除は管理者のみ実行できます。"
      );

      return;
    }

    const reason =
      (
        $("#historyDeleteReason")
          ?.value ||
        ""
      ).trim();

    const comment =
      (
        $("#historyDeleteComment")
          ?.value ||
        ""
      ).trim();

    if (!reason) {
      alert(
        "削除理由を選択してください。"
      );

      return;
    }

    if (
      reason === "その他" &&
      !comment
    ) {
      alert(
        "「その他」を選択した場合は、補足を入力してください。"
      );

      return;
    }

    if (!navigator.onLine) {
      alert(
        "配布実績の削除はオンライン時のみ利用できます。"
      );

      return;
    }

    const confirmed =
      window.confirm(
        `${record.postingDate}・${formatNumber(
          record.quantity
        )}部の実績を削除します。\n\n削除後は通常の履歴・集計・成果・月間レポートから除外されます。\n\n実行してよろしいですか？`
      );

    if (!confirmed) {
      return;
    }

    button.disabled = true;
    button.textContent =
      "削除しています…";

    try {
      await dataRepository
        .softDelete(
          state.deleteDraft
            .postingId,
          state.deleteDraft
            .expectedVersion,
          reason,
          comment
        );

      state.deleteDraft =
        null;

      state.selectedHistoryRecordId =
        null;

      renderHome();
      renderHistory();
      renderAchievements();

      alert(
        "配布実績を削除しました。変更履歴は監査用に保持されています。"
      );

      navigate(
        "history"
      );

    } catch (deleteError) {
      console.error(
        "Posting delete failed.",
        deleteError
      );

      if (
        deleteError?.code ===
          "POSTING_VERSION_CONFLICT" ||
        deleteError?.message ===
          "POSTING_VERSION_CONFLICT"
      ) {
        alert(
          "この配布実績は別の画面で更新されています。削除せず、最新データを読み込み直します。"
        );

        try {
          await dataRepository
            .reloadFromFirestore();

          state.deleteDraft =
            null;

          navigate(
            "history-detail"
          );

        } catch (
          reloadError
        ) {
          console.error(
            "Posting reload after delete conflict failed.",
            reloadError
          );
        }

      } else if (
        deleteError?.message ===
        "POSTING_DELETE_ONLINE_REQUIRED"
      ) {
        alert(
          "配布実績の削除はオンライン時のみ利用できます。"
        );

      } else if (
        deleteError?.message ===
          "POSTING_ADMIN_REQUIRED" ||
        deleteError?.code ===
          "permission-denied"
      ) {
        alert(
          "配布実績の削除は管理者のみ実行できます。"
        );

      } else {
        alert(
          "配布実績を削除できませんでした。通信状態を確認して、もう一度お試しください。"
        );
      }

    } finally {
      button.disabled = false;
      button.textContent =
        "この実績を削除する";
    }
  }


  function historyEditParticipantChoices(
    record
  ) {
    const combined =
      new Map();

    state.postingParticipants
      .forEach(
        (person) => {
          combined.set(
            person.personId,
            {
              personId:
                person.personId,

              name:
                person.name,

              current:
                true
            }
          );
        }
      );

    (
      record?.participants ||
      []
    ).forEach(
      (participant) => {
        const id =
          participant
            .participantId;

        if (
          !combined.has(id)
        ) {
          combined.set(
            id,
            {
              personId:
                id,

              name:
                names.participant(
                  id
                ),

              current:
                false
            }
          );
        }
      }
    );

    return [...combined.values()]
      .sort(
        (a, b) =>
          String(
            a.name || ""
          ).localeCompare(
            String(
              b.name || ""
            ),
            "ja"
          )
      );
  }


  function beginHistoryEdit() {
    const record =
      selectedHistoryRecord();

    if (!record) {
      alert(
        "修正する配布実績を読み込めません。"
      );

      return;
    }

    if (!navigator.onLine) {
      alert(
        "配布実績の修正はオンライン時のみ利用できます。"
      );

      return;
    }

    const model =
      window
        .SeedStudioPostingRecordModel;

    state.editDraft = {
      activityType:record.activityType,
      staffSteps:record.staffSteps,
      postingId:
        record.id,

      expectedVersion:
        model
          ?.getVersion(
            record
          ) ||
        1,

      original: {
        ...(Object.hasOwn(record,"activityType") ? {activityType:record.activityType} : {}),
        ...(Object.hasOwn(record,"staffSteps") ? {staffSteps:record.staffSteps} : {}),
        postingDate:
          record.postingDate,

        staffId:
          record.staffId,
        ...(Object.hasOwn(record,"staffIds")?{staffIds:staffIdsFor(record)}:{}),

        flyerId:
          record.flyerId,

        quantity:
          Number(
            record.quantity ||
            0
          ),

        participants:
          (
            record.participants ||
            []
          ).map(
            (participant) => ({
              participantId:
                participant
                  .participantId,

              steps:
                Number(
                  participant.steps ||
                  0
                )
            })
          ),

        area:
          record.area?.type ===
            "Polygon"
            ? {
                type:
                  "Polygon",

                coordinates:
                  (
                    record.area
                      .coordinates ||
                    []
                  ).map(
                    (
                      coordinate
                    ) => [
                      Number(
                        coordinate[0]
                      ),

                      Number(
                        coordinate[1]
                      )
                    ]
                  )
              }
            : null
      },

      postingDate:
        record.postingDate,

      staffId:
        record.staffId,
      staffIds:staffIdsFor(record),

      flyerId:
        record.flyerId,

      quantity:
        Number(
          record.quantity ||
          0
        ),

      participantIds:
        (
          record.participants ||
          []
        ).map(
          (participant) =>
            participant
              .participantId
        ),

      participantSteps:
        Object.fromEntries(
          (
            record.participants ||
            []
          ).map(
            (participant) => [
              participant
                .participantId,

              Number(
                participant.steps ||
                0
              )
            ]
          )
        ),

      reason:
        ""
    };

    if (MULTI_FLYER_UI_ENABLED) {
      const selected = flyerUiFactory().getEditDraft(record);
      state.editDraft.flyerIds = selected.flyerIds;
      state.editDraft.originalFlyerIds = selected.originalFlyerIds;
      state.editDraft.originalHasFlyerIds = selected.originalHasFlyerIds;
    }

    state.editMapPoints =
      state.editDraft
        .original
        .area
        ?.coordinates
        ?.map(
          (
            coordinate
          ) => [
            coordinate[0],
            coordinate[1]
          ]
        ) ||
      [];

    navigate(
      "history-edit"
    );
  }


  function historyEditSelectOptions(
    items,
    currentId,
    labelResolver
  ) {
    const active =
      items.filter(
        (item) =>
          item.active
      );

    const hasCurrent =
      active.some(
        (item) =>
          item.id ===
          currentId
      );

    const values =
      hasCurrent ||
      !currentId
        ? active
        : [
            {
              id:
                currentId,

              name:
                labelResolver(
                  currentId
                ),

              active:
                false
            },
            ...active
          ];

    return values
      .map(
        (item) => `
          <option
            value="${escapeHtml(
              item.id
            )}"
            ${
              item.id ===
              currentId
                ? "selected"
                : ""
            }
          >
            ${escapeHtml(
              item.name
            )}${
              item.active
                ? ""
                : "（過去）"
            }
          </option>
        `
      )
      .join("");
  }


  function renderHistoryEditParticipants() {
    const list =
      $(
        "#historyEditParticipants"
      );

    const record =
      selectedHistoryRecord();

    if (
      !list ||
      !record ||
      !state.editDraft
    ) {
      return;
    }

    const selected =
      new Set(
        state.editDraft
          .participantIds ||
        []
      );

    list.innerHTML =
      historyEditParticipantChoices(
        record
      )
        .map(
          (person) => {
            const isSelected =
              selected.has(
                person.personId
              );

            return `
              <div
                class="posting-edit-participant ${
                  isSelected
                    ? "is-selected"
                    : ""
                }"
              >
                <label class="posting-edit-participant__person">
                  <input
                    class="js-history-edit-participant"
                    type="checkbox"
                    value="${escapeHtml(
                      person.personId
                    )}"
                    ${
                      isSelected
                        ? "checked"
                        : ""
                    }
                  >

                  <span>
                    ${escapeHtml(
                      person.name
                    )}

                    ${
                      person.current
                        ? ""
                        : '<small>過去の参加者</small>'
                    }
                  </span>
                </label>

                <div
                  class="number-input posting-edit-participant__steps ${
                    isSelected
                      ? ""
                      : "is-hidden"
                  }"
                >
                  <input
                    class="input js-history-edit-step"
                    type="number"
                    min="1"
                    inputmode="numeric"
                    data-id="${escapeHtml(
                      person.personId
                    )}"
                    value="${
                      isSelected
                        ? escapeHtml(
                            state.editDraft
                              .participantSteps[
                                person
                                  .personId
                              ] ||
                            ""
                          )
                        : ""
                    }"
                    ${
                      isSelected
                        ? ""
                        : "disabled"
                    }
                  >

                  <span>
                    歩
                  </span>
                </div>
              </div>
            `;
          }
        )
        .join("");
  }


  function renderHistoryEdit() {
    const staffOnly = isStaffOnly(state.editDraft);
    $("#historyStaffStepsField")?.classList.toggle("is-hidden", !staffOnly);
    if ($("#historyStaffSteps")) $("#historyStaffSteps").value = state.editDraft?.staffSteps ?? "";
    if ($("#historyEditActivityType")) $("#historyEditActivityType").textContent = staffOnly ? "職員のみ活動（利用者0名）" : "通常活動";
    if ($("#historyEditStaff")) $("#historyEditStaff").disabled = staffOnly;
    const record =
      selectedHistoryRecord();

    if (
      !record ||
      !state.editDraft ||
      state.editDraft
        .postingId !==
        record.id
    ) {
      navigate(
        "history-detail"
      );

      return;
    }

    if (
      $("#historyEditPostingDate")
    ) {
      $("#historyEditPostingDate")
        .value =
          state.editDraft
            .postingDate ||
          "";
    }

    if (
      $("#historyEditStaff")
    ) {
      $("#historyEditStaff")
        .innerHTML =
          historyEditSelectOptions(
            master.staff,
            state.editDraft
              .staffId,
            names.staff
          );
    }

    renderHistoryStaffCollaborators();
    if (MULTI_FLYER_UI_ENABLED) {
      renderEditFlyerChoices();
    } else if ($("#historyEditFlyer")) {
      $("#historyEditFlyer").innerHTML =
        historyEditSelectOptions(master.flyers, state.editDraft.flyerId, names.flyer);
    }

    if (
      $("#historyEditQuantity")
    ) {
      $("#historyEditQuantity")
        .value =
          state.editDraft
            .quantity ||
          "";
    }

    if (
      $("#historyEditReason")
    ) {
      $("#historyEditReason")
        .value =
          state.editDraft
            .reason ||
          "";
    }

    if (
      $("#historyEditVersion")
    ) {
      $("#historyEditVersion")
        .textContent =
          `v${
            state.editDraft
              .expectedVersion
          } を編集中`;
    }

    renderHistoryEditParticipants();
  }


  function syncHistoryEditDraft() {
    if (!state.editDraft) {
      return;
    }

    state.editDraft.postingDate =
      $("#historyEditPostingDate")
        ?.value ||
      "";

    state.editDraft.staffId =
      $("#historyEditStaff")
        ?.value ||
      "";

    const lead=state.editDraft.staffId;
    state.editDraft.staffIds=selectedStaffIds(lead, selectedCollaboratorIds("#historyStaffCollaborators"), state.editDraft.staffIds);
    if (MULTI_FLYER_UI_ENABLED) {
      state.editDraft.flyerIds = editFlyerUi?.getSelected() || [];
      state.editDraft.flyerId = state.editDraft.flyerIds[0] || "";
    } else {
      state.editDraft.flyerId = $("#historyEditFlyer")?.value || "";
    }

    state.editDraft.quantity =
      Number(
        $("#historyEditQuantity")
          ?.value ||
        0
      );

    state.editDraft.reason =
      $("#historyEditReason")
        ?.value ||
      "";
  }


  function drawHistoryEditPolygon() {
    if (
      !state.editMap ||
      !window.google?.maps
    ) {
      return;
    }

    state.editMarkers.forEach(
      (marker) =>
        marker.setMap(null)
    );

    state.editMarkers = [];

    if (state.editPolygon) {
      state.editPolygon.setMap(
        null
      );

      state.editPolygon = null;
    }

    const path =
      toLatLngPath(
        state.editMapPoints
      );

    if (path.length >= 2) {
      state.editPolygon =
        new google.maps.Polygon({
          paths:
            path,

          strokeColor:
            "#2F6D4F",

          strokeOpacity:
            1,

          strokeWeight:
            3,

          fillColor:
            "#2F6D4F",

          fillOpacity:
            path.length >= 3
              ? 0.22
              : 0.08,

          map:
            state.editMap,

          clickable:
            false
        });
    }

    path.forEach(
      (
        position,
        index
      ) => {
        const marker =
          new google.maps.Marker({
            position,

            map:
              state.editMap,

            label: {
              text:
                String(
                  index + 1
                ),

              color:
                "#ffffff",

              fontWeight:
                "700"
            },

            title:
              `頂点 ${
                index + 1
              }`
          });

        state.editMarkers.push(
          marker
        );
      }
    );

    const status =
      $(
        "#historyEditAreaStatus"
      );

    if (status) {
      status.textContent =
        state.editMapPoints
          .length >= 3
          ? `現在 ${
              state.editMapPoints
                .length
            }点で範囲を指定中`
          : "地図をタップして3点以上を指定してください";
    }
  }


  async function initHistoryEditMap() {
    if (!state.editDraft) {
      return;
    }

    const statusId =
      "#historyEditMapStatus";

    try {
      setMapStatus(
        statusId,
        "Google Mapsを読み込み中…"
      );

      await loadGoogleMaps();

      if (!state.editMap) {
        state.editMap =
          new google.maps.Map(
            $(
              "#historyEditGoogleMap"
            ),
            {
              center:
                DEFAULT_CENTER,

              zoom:
                DEFAULT_ZOOM,

              mapTypeControl:
                false,

              streetViewControl:
                false,

              fullscreenControl:
                false,

              clickableIcons:
                false,

              gestureHandling:
                "greedy"
            }
          );

        state.editMap.addListener(
          "click",
          (event) => {
            state.editMapPoints.push([
              event.latLng.lng(),
              event.latLng.lat()
            ]);

            drawHistoryEditPolygon();
          }
        );
      }

      drawHistoryEditPolygon();

      fitMapToCoordinates(
        state.editMap,
        state.editMapPoints
      );

      hideMapStatus(
        statusId
      );

      window.setTimeout(
        () =>
          google.maps.event
            .trigger(
              state.editMap,
              "resize"
            ),
        50
      );
    } catch (error) {
      console.error(
        "History edit map error.",
        error
      );

      setMapStatus(
        statusId,
        "Google Mapsを表示できませんでした。",
        true
      );
    }
  }


  function historyEditChanges() {
    const draft =
      state.editDraft;

    if (!draft) {
      return {};
    }

    const next = {
      postingDate:
        draft.postingDate,

      staffId:
        draft.staffId,
      ...(draft.staffIds?.length>1||Object.hasOwn(draft.original,"staffIds")?{staffIds:draft.staffIds}:{}),

      flyerId:
        draft.flyerId,

      quantity:
        Number(
          draft.quantity ||
          0
        ),

      participants:
        (
          draft.participantIds ||
          []
        ).map(
          (id) => ({
            participantId:
              id,

            steps:
              Number(
                draft.participantSteps[
                  id
                ] ||
              0
            )
          })
        ),

      area: {
        type:
          "Polygon",

        coordinates:
          state.editMapPoints
            .map(
              (
                coordinate
              ) => [
                Number(
                  coordinate[0]
                ),

                Number(
                  coordinate[1]
                )
              ]
            )
      }
    };

    if (isStaffOnly(draft)) next.staffSteps = staffStepsValue("#historyStaffSteps");
    const changes = {};

    Object.keys(next)
      .forEach(
        (key) => {
          if (
            JSON.stringify(
              next[key]
            ) !==
            JSON.stringify(
              draft.original[
                key
              ]
            )
          ) {
            changes[key] =
              next[key];
          }
        }
      );

    if (MULTI_FLYER_UI_ENABLED) {
      delete changes.flyerId;
      Object.assign(changes, flyerUiFactory().getFlyerChanges(draft));
    }

    return changes;
  }


  async function saveHistoryEdit() {
    const button =
      $("#historyEditSaveButton");

    if (
      !button ||
      button.disabled ||
      !state.editDraft
    ) {
      return;
    }

    syncHistoryEditDraft();

    const draft =
      state.editDraft;

    if (!navigator.onLine) {
      alert(
        "配布実績の修正はオンライン時のみ利用できます。"
      );

      return;
    }

    if (
      !draft.postingDate ||
      !draft.staffId ||
      (MULTI_FLYER_UI_ENABLED ? !draft.flyerIds?.length : !draft.flyerId) ||
      draft.quantity <= 0
    ) {
      alert(
        "配布日・担当職員・チラシ・配布部数を確認してください。"
      );

      return;
    }

    if (
      !isStaffOnly(draft) && !draft.participantIds
        .length
    ) {
      alert(
        "参加した人を1名以上選択してください。"
      );

      return;
    }

    const validSteps =
      draft.participantIds
        .every(
          (id) =>
            Number(
              draft
                .participantSteps[
                  id
                ] ||
              0
            ) > 0
        );

    if (!validSteps) {
      alert(
        "参加した人全員の歩数を入力してください。"
      );

      return;
    }

    if (
      state.editMapPoints
        .length < 3
    ) {
      alert(
        "配布範囲は地図上で3点以上指定してください。"
      );

      return;
    }

    let changes;
    try { changes = historyEditChanges(); }
    catch (_) {alert("職員歩数は空欄または0以上の整数で入力してください。");return;}

    if (
      !Object.keys(
        changes
      ).length
    ) {
      alert(
        "変更された項目がありません。"
      );

      return;
    }

    button.disabled = true;
    button.textContent =
      "保存しています…";

    try {
      const saved =
        await dataRepository
          .update(
            draft.postingId,
            draft.expectedVersion,
            changes,
            draft.reason
          );

      state.editDraft =
        null;

      state.editMapPoints =
        [];

      state.selectedHistoryRecordId =
        saved.id;

      renderHome();
      renderHistory();
      renderAchievements();

      alert(
        "配布実績を修正しました。"
      );

      navigate(
        "history-detail"
      );
    } catch (error) {
      console.error(
        "Posting edit failed.",
        error
      );

      if (
        error?.code ===
          "POSTING_VERSION_CONFLICT" ||
        error?.message ===
          "POSTING_VERSION_CONFLICT"
      ) {
        alert(
          "この配布実績は別の画面で更新されています。最新データを読み込み直します。"
        );

        try {
          await dataRepository
            .reloadFromFirestore();

          state.editDraft =
            null;

          navigate(
            "history-detail"
          );
        } catch (
          reloadError
        ) {
          console.error(
            "Posting reload after conflict failed.",
            reloadError
          );
        }

      } else if (
        error?.message ===
        "POSTING_EDIT_ONLINE_REQUIRED"
      ) {
        alert(
          "配布実績の修正はオンライン時のみ利用できます。"
        );

      } else if (
        error?.code ===
        "permission-denied"
      ) {
        alert(
          "この配布実績を修正する権限がありません。"
        );

      } else {
        alert(
          "修正内容を保存できませんでした。通信状態を確認して、もう一度お試しください。"
        );
      }
    } finally {
      button.disabled = false;
      button.textContent =
        "変更を保存する";
    }
  }


  async function renderHistoryDetailMap() {
    const record =
      selectedHistoryRecord();

    const statusId =
      "#historyDetailMapStatus";

    if (
      !record ||
      record.area?.type !==
        "Polygon" ||
      !Array.isArray(
        record.area.coordinates
      ) ||
      record.area.coordinates
        .length < 3
    ) {
      setMapStatus(
        statusId,
        "配布範囲の記録がありません。"
      );

      return;
    }

    try {
      setMapStatus(
        statusId,
        "Google Mapsを読み込み中…"
      );

      await loadGoogleMaps();

      if (
        !state.historyDetailMap
      ) {
        state.historyDetailMap =
          new google.maps.Map(
            $(
              "#historyDetailGoogleMap"
            ),
            {
              center:
                DEFAULT_CENTER,

              zoom:
                DEFAULT_ZOOM,

              mapTypeControl:
                false,

              streetViewControl:
                false,

              fullscreenControl:
                false,

              clickableIcons:
                false
            }
          );
      }

      if (
        state.historyDetailPolygon
      ) {
        state.historyDetailPolygon
          .setMap(null);
      }

      state.historyDetailPolygon =
        new google.maps.Polygon({
          paths:
            toLatLngPath(
              record.area
                .coordinates
            ),

          strokeColor:
            "#2F6D4F",

          strokeOpacity:
            1,

          strokeWeight:
            2,

          fillColor:
            "#2F6D4F",

          fillOpacity:
            0.2,

          map:
            state.historyDetailMap,

          clickable:
            false
        });

      fitMapToCoordinates(
        state.historyDetailMap,
        record.area.coordinates
      );

      hideMapStatus(
        statusId
      );

      window.setTimeout(
        () =>
          google.maps.event
            .trigger(
              state.historyDetailMap,
              "resize"
            ),
        50
      );
    } catch (error) {
      console.error(
        "History detail map error.",
        error
      );

      setMapStatus(
        statusId,
        "Google Mapsを表示できませんでした。",
        true
      );
    }
  }

  // ============================================================
  // Distribution status
  // ============================================================

  async function renderMapStatus() {
    const records =
      dataRepository.loadActive();

    if ($("#mapStatusList")) {
      $("#mapStatusList").innerHTML =
        records
          .map(
            (record) => `
              <article class="history-item">
                <b>
                  ${escapeHtml(
                    record.postingDate
                  )}
                  　
                  ${formatNumber(
                    record.quantity
                  )}部
                </b>

                <small>
                  ${flyerNamesHtml(record)}
                </small>
              </article>
            `
          )
          .join("");
    }

    const statusId =
      "#historyMapStatus";

    try {
      setMapStatus(
        statusId,
        "Google Mapsを読み込み中…"
      );

      await loadGoogleMaps();

      if (!state.historyMap) {
        state.historyMap =
          new google.maps.Map(
            $("#historyGoogleMap"),
            {
              center:
                DEFAULT_CENTER,

              zoom:
                DEFAULT_ZOOM,

              mapTypeControl:
                false,

              streetViewControl:
                false,

              fullscreenControl:
                false,

              clickableIcons:
                false
            }
          );
      }

      state.historyPolygons.forEach(
        (polygon) =>
          polygon.setMap(null)
      );

      state.historyPolygons = [];

      const geoRecords =
        getGeoRecords();

      const allCoordinates = [];

      geoRecords.forEach(
        (record, index) => {
          allCoordinates.push(
            ...record.area.coordinates
          );

          const opacity =
            Math.max(
              0.08,
              0.24 -
                index * 0.015
            );

          const polygon =
            new google.maps.Polygon({
              paths:
                toLatLngPath(
                  record.area.coordinates
                ),

              strokeColor:
                "#2F6D4F",

              strokeOpacity:
                0.85,

              strokeWeight:
                2,

              fillColor:
                "#2F6D4F",

              fillOpacity:
                opacity,

              map:
                state.historyMap,

              clickable:
                false
            });

          state.historyPolygons.push(
            polygon
          );
        }
      );

      if (allCoordinates.length) {
        fitMapToCoordinates(
          state.historyMap,
          allCoordinates
        );
      }

      hideMapStatus(statusId);

      window.setTimeout(
        () =>
          google.maps.event.trigger(
            state.historyMap,
            "resize"
          ),
        50
      );
    } catch (error) {
      console.error(
        "History map error.",
        error
      );

      setMapStatus(
        statusId,
        "Google Mapsを表示できませんでした。",
        true
      );
    }
  }

  // ============================================================
  // Monthly report selector / preview
  // Phase MR-2
  // ============================================================

  function formatYmJa(ym) {
    if (
      typeof ym !== "string" ||
      !/^\d{4}-\d{2}$/.test(ym)
    ) {
      return ym || "";
    }

    return `${Number(
      ym.slice(0, 4)
    )}年${Number(
      ym.slice(5, 7)
    )}月`;
  }

  function getMonthlyReportParticipants(
    targetYm
  ) {
    const monthlyReport =
      window.SeedStudioMonthlyReport;

    if (
      !monthlyReport ||
      !targetYm
    ) {
      return [];
    }

    const ids =
      new Set();

    dataRepository
      .loadActive()
      .forEach(
        (record) => {
          if (
            !monthlyReport
              .isValidIsoDate(
                record?.postingDate
              ) ||
            record.postingDate
              .slice(0, 7) !==
              targetYm
          ) {
            return;
          }

          (
            Array.isArray(
              record.participants
            )
              ? record.participants
              : []
          ).forEach(
            (participant) => {
              const participantId =
                participant
                  ?.participantId;

              if (
                typeof participantId ===
                  "string" &&
                participantId.trim()
              ) {
                ids.add(
                  participantId.trim()
                );
              }
            }
          );
        }
      );

    return [...ids]
      .map(
        (participantId) => ({
          participantId,

          name:
            names.participant(
              participantId
            )
        })
      )
      .sort(
        (a, b) =>
          String(
            a.name || ""
          ).localeCompare(
            String(
              b.name || ""
            ),
            "ja"
          )
      );
  }

  function hideMonthlyReportPreview() {
    $("#monthlyReportPreview")
      ?.classList.add(
        "is-hidden"
      );

    $("#monthlyReportPrintActions")
      ?.classList.add(
        "is-hidden"
      );

    $("#monthlyReportSheetWrapper")
      ?.classList.add(
        "is-hidden"
      );
  }

  function renderMonthlyReportParticipantSelect() {
    const monthInput =
      $("#monthlyReportMonthInput");

    const select =
      $("#monthlyReportParticipantSelect");

    const empty =
      $("#monthlyReportParticipantEmpty");

    const previewButton =
      $("#monthlyReportPreviewButton");

    if (
      !monthInput ||
      !select
    ) {
      return;
    }

    const targetYm =
      monthInput.value ||
      currentYm();

    if (!monthInput.value) {
      monthInput.value =
        targetYm;
    }

    const previous =
      select.value;

    const participants =
      getMonthlyReportParticipants(
        targetYm
      );

    select.innerHTML =
      participants
        .map(
          (person) =>
            `<option value="${escapeHtml(
              person.participantId
            )}">${escapeHtml(
              person.name
            )}</option>`
        )
        .join("");

    if (
      previous &&
      participants.some(
        (person) =>
          person.participantId ===
          previous
      )
    ) {
      select.value =
        previous;
    }

    const hasParticipants =
      participants.length > 0;

    select.disabled =
      !hasParticipants;

    if (previewButton) {
      previewButton.disabled =
        !hasParticipants;
    }

    empty?.classList.toggle(
      "is-hidden",
      hasParticipants
    );

    hideMonthlyReportPreview();
  }

  function initializeMonthlyReportSelection() {
    const monthInput =
      $("#monthlyReportMonthInput");

    if (!monthInput) {
      return;
    }

    if (!monthInput.value) {
      monthInput.value =
        currentYm();
    }

    renderMonthlyReportParticipantSelect();
  }

  function updateMonthlyReportTemplateScale() {
    const wrapper =
      $("#monthlyReportSheetWrapper");

    const sheet =
      $("#monthlyReportSheet");

    if (
      !wrapper ||
      !sheet
    ) {
      return;
    }

    const canvasWidth =
      1055;

    const canvasHeight =
      1491;

    const availableWidth =
      Math.max(
        1,
        wrapper.clientWidth -
          16
      );

    const scale =
      Math.min(
        1,
        availableWidth /
          canvasWidth
      );

    sheet.style.transformOrigin =
      "top left";

    sheet.style.transform =
      `scale(${scale})`;

    sheet.style.marginLeft =
      `${Math.max(
        0,
        (
          availableWidth -
          canvasWidth *
            scale
        ) / 2
      )}px`;

    wrapper.style.height =
      `${Math.ceil(
        canvasHeight *
          scale
      ) + 20}px`;
  }


  function renderMonthlyReportSheet(
    stats,
    participantName,
    targetYm
  ) {
    const setText = (
      selector,
      value
    ) => {
      const element =
        $(selector);

      if (element) {
        element.textContent =
          value;
      }
    };


    // ----------------------------------------------------------
    // Title
    // Background already contains the gold ribbon.
    // Overlay only the dynamic title text.
    // ----------------------------------------------------------

    const title =
      `${participantName}さんの ${formatYmJa(
        targetYm
      )} Posting Record`;

    const titleElement =
      $("#monthlyReportA4Title");

    if (titleElement) {
      titleElement.textContent =
        title;

      titleElement.style.fontSize =
        title.length >= 34
          ? "27px"
          : title.length >= 29
            ? "30px"
            : "34px";
    }


    // ----------------------------------------------------------
    // Monthly values
    // Only variable values are overlaid.
    // Labels / cards / units styling live in the image template.
    // ----------------------------------------------------------

    setText(
      "#monthlyReportA4Steps",
      formatNumber(
        stats.monthly.steps
      )
    );

    setText(
      "#monthlyReportA4Days",
      `${formatNumber(
        stats.monthly
          .participationDays
      )}日`
    );

    setText(
      "#monthlyReportA4Average",
      `${formatNumber(
        stats.monthly
          .averageDailySteps
      )}歩`
    );

    setText(
      "#monthlyReportA4Best",
      `${formatNumber(
        stats.monthly
          .bestDailySteps
      )}歩`
    );

    setText(
      "#monthlyReportA4Calories",
      `${formatNumber(
        stats.monthly.calories
      )}kcal`
    );

    setText(
      "#monthlyReportA4Quantity",
      `${formatNumber(
        stats.monthly
          .relatedQuantity
      )}部`
    );


    // ----------------------------------------------------------
    // Lifetime values
    // ----------------------------------------------------------

    setText(
      "#monthlyReportA4LifetimeSteps",
      `${formatNumber(
        stats.lifetime.steps
      )}歩`
    );

    setText(
      "#monthlyReportA4LifetimeCalories",
      `${formatNumber(
        stats.lifetime.calories
      )}kcal`
    );

    setText(
      "#monthlyReportA4LifetimeDays",
      `${formatNumber(
        stats.lifetime
          .participationDays
      )}日`
    );

    setText(
      "#monthlyReportA4LifetimeQuantity",
      `${formatNumber(
        stats.lifetime
          .relatedQuantity
      )}部`
    );


    // ----------------------------------------------------------
    // Highlights
    // The template already contains the three card designs:
    // best / previous month / achievement.
    // Overlay text only.
    // ----------------------------------------------------------

    const highlightContainer =
      $("#monthlyReportA4Highlights");

    if (highlightContainer) {
      const bestValue =
        `最高 ${formatNumber(
          stats.monthly
            .bestDailySteps
        )}歩`;

      const previousValue =
        stats.previousMonth
          .hasActivity
          ? `${
              stats.previousMonth
                .difference > 0
                ? "+"
                : ""
            }${formatNumber(
              stats.previousMonth
                .difference
            )}歩`
          : "";

      const newlyAchieved =
        Array.isArray(
          stats.milestones
            .newlyAchieved
        )
          ? stats.milestones
              .newlyAchieved
          : [];

      let achievementValue =
        "";

      if (
        newlyAchieved.length
      ) {
        const highest =
          newlyAchieved[
            newlyAchieved.length -
              1
          ];

        achievementValue =
          `${formatNumber(
            highest
          )}歩\nマイルストーン達成！`;
      }

      highlightContainer.innerHTML =
        `
          <div class="monthly-report-template__highlight-value monthly-report-template__highlight-value--best">
            ${escapeHtml(
              bestValue
            )}
          </div>

          <div class="monthly-report-template__highlight-value monthly-report-template__highlight-value--previous">
            ${escapeHtml(
              previousValue
            )}
          </div>

          <div class="monthly-report-template__highlight-value monthly-report-template__highlight-value--achievement">
            ${escapeHtml(
              achievementValue
            ).replace(
              /\n/g,
              "<br>"
            )}
          </div>
        `;
    }


    // ----------------------------------------------------------
    // Daily steps chart
    // The template already contains axes / grid / day labels.
    // Overlay only the bars.
    // Scale is fixed at 10,000 steps to match the template axis.
    // Values above 10,000 are capped visually at the top.
    // ----------------------------------------------------------

    const chartContainer =
      $("#monthlyReportChart");

    if (chartContainer) {
      const dailyByDay =
        new Map(
          (
            Array.isArray(
              stats.daily
            )
              ? stats.daily
              : []
          ).map(
            (item) => [
              Number(
                String(
                  item.date || ""
                ).slice(
                  8,
                  10
                )
              ),
              Number(
                item.steps ||
                0
              )
            ]
          )
        );

      const bars =
        [];

      for (
        let day = 1;
        day <= 31;
        day += 1
      ) {
        const steps =
          Math.max(
            0,
            dailyByDay.get(
              day
            ) || 0
          );

        const ratio =
          Math.min(
            1,
            steps / 10000
          );

        const isBest =
          steps > 0 &&
          steps ===
            stats.monthly
              .bestDailySteps;

        bars.push(
          `
            <div class="monthly-report-template__chart-slot">
              <div
                class="monthly-report-template__chart-bar${isBest ? " is-best" : ""}"
                style="height:${Math.max(
                  steps > 0
                    ? 5
                    : 0,
                  ratio * 100
                )}%"
                title="${day}日：${formatNumber(
                  steps
                )}歩"
              ></div>
            </div>
          `
        );
      }

      chartContainer.innerHTML =
        bars.join("");
    }


    // ----------------------------------------------------------
    // Milestones
    // Background contains the line, circles, values and labels.
    // Overlay only achieved / next states.
    // ----------------------------------------------------------

    const milestoneContainer =
      $("#monthlyReportA4Milestones");

    if (milestoneContainer) {
      const allMilestones =
        Array.isArray(
          window
            .SeedStudioMonthlyReport
            ?.milestoneSteps
        )
          ? window
              .SeedStudioMonthlyReport
              .milestoneSteps
          : milestoneSteps;

      milestoneContainer.innerHTML =
        allMilestones
          .map(
            (goal) => {
              const achieved =
                stats.lifetime
                  .steps >=
                goal;

              const next =
                !achieved &&
                stats.milestones
                  .nextGoal ===
                goal;

              if (
                !achieved &&
                !next
              ) {
                return `
                  <div class="monthly-report-template__milestone-state"></div>
                `;
              }

              return `
                <div class="monthly-report-template__milestone-state ${
                  achieved
                    ? "is-achieved"
                    : "is-next"
                }">
                  <span>
                    ${
                      achieved
                        ? "✓"
                        : ""
                    }
                  </span>
                  ${
                    next
                      ? '<small>次はここ！</small>'
                      : ""
                  }
                </div>
              `;
            }
          )
          .join("");
    }


    // ----------------------------------------------------------
    // Fixed 1055 x 1491 virtual A4 canvas.
    // The whole sheet scales as one object for preview.
    // ----------------------------------------------------------

    updateMonthlyReportTemplateScale();

    if (
      !window
        .__seedStudioMonthlyReportResizeBound
    ) {
      window.addEventListener(
        "resize",
        updateMonthlyReportTemplateScale
      );

      window
        .__seedStudioMonthlyReportResizeBound =
        true;
    }
  }


  async function printMonthlyReport() {
    const wrapper =
      $("#monthlyReportSheetWrapper");

    const sheet =
      $("#monthlyReportSheet");

    if (
      !wrapper ||
      !sheet ||
      wrapper.classList.contains(
        "is-hidden"
      )
    ) {
      return;
    }

    const backgroundImage =
      sheet.querySelector(
        ".monthly-report-template__background"
      );

    try {
      if (
        backgroundImage &&
        !backgroundImage.complete &&
        typeof backgroundImage.decode ===
          "function"
      ) {
        await backgroundImage.decode();
      }
    } catch (error) {
      console.warn(
        "Monthly report background decode failed before print.",
        error
      );
    }

    document.body.classList.add(
      "is-printing-monthly-report"
    );

    requestAnimationFrame(
      () => {
        window.print();
      }
    );
  }


  function renderMonthlyReportPreview() {
    const monthlyReport =
      window.SeedStudioMonthlyReport;

    const targetYm =
      $("#monthlyReportMonthInput")
        ?.value ||
      "";

    const participantId =
      $("#monthlyReportParticipantSelect")
        ?.value ||
      "";

    if (
      !monthlyReport ||
      !targetYm ||
      !participantId
    ) {
      hideMonthlyReportPreview();
      return;
    }

    let stats;

    try {
      stats =
        monthlyReport
          .buildMonthlyReportStats(
            dataRepository.loadActive(),
            participantId,
            targetYm
          );
    } catch (error) {
      console.error(
        "Monthly report aggregation failed.",
        error
      );

      alert(
        "月間成果を集計できませんでした。"
      );

      return;
    }

    if (
      stats.monthly
        .participationDays <=
      0
    ) {
      hideMonthlyReportPreview();

      alert(
        "この月のポスティング実績はありません。"
      );

      return;
    }

    const participantName =
      names.participant(
        participantId
      );

    if ($("#monthlyReportPreviewTitle")) {
      $("#monthlyReportPreviewTitle").textContent =
        `${participantName}さん・${formatYmJa(
          targetYm
        )}`;
    }

    if ($("#monthlyReportSteps")) {
      $("#monthlyReportSteps").textContent =
        `${formatNumber(
          stats.monthly.steps
        )}歩`;
    }

    if ($("#monthlyReportDays")) {
      $("#monthlyReportDays").textContent =
        `${formatNumber(
          stats.monthly
            .participationDays
        )}日`;
    }

    if ($("#monthlyReportAverage")) {
      $("#monthlyReportAverage").textContent =
        `${formatNumber(
          stats.monthly
            .averageDailySteps
        )}歩`;
    }

    if ($("#monthlyReportBest")) {
      $("#monthlyReportBest").textContent =
        `${formatNumber(
          stats.monthly
            .bestDailySteps
        )}歩`;
    }

    if ($("#monthlyReportCalories")) {
      $("#monthlyReportCalories").textContent =
        `約${formatNumber(
          stats.monthly.calories
        )}kcal`;
    }

    if ($("#monthlyReportQuantity")) {
      $("#monthlyReportQuantity").textContent =
        `${formatNumber(
          stats.monthly
            .relatedQuantity
        )}部`;
    }

    const previousRow =
      $("#monthlyReportPreviousRow");

    if (previousRow) {
      if (
        stats.previousMonth
          .hasActivity
      ) {
        const difference =
          stats.previousMonth
            .difference;

        previousRow.textContent =
          `前月比：${
            difference > 0
              ? "+"
              : ""
          }${formatNumber(
            difference
          )}歩`;

        previousRow.classList.remove(
          "is-hidden"
        );
      } else {
        previousRow.classList.add(
          "is-hidden"
        );
      }
    }

    if ($("#monthlyReportLifetimeRow")) {
      $("#monthlyReportLifetimeRow").textContent =
        `対象月末までの累計：${formatNumber(
          stats.lifetime.steps
        )}歩・${formatNumber(
          stats.lifetime
            .participationDays
        )}日参加`;
    }

    if ($("#monthlyReportMilestoneRow")) {
      const newlyAchieved =
        stats.milestones
          .newlyAchieved;

      if (
        newlyAchieved.length
      ) {
        $("#monthlyReportMilestoneRow").textContent =
          `今月達成：${newlyAchieved
            .map(
              (goal) =>
                `${formatNumber(
                  goal
                )}歩`
            )
            .join("・")}`;
      } else if (
        stats.milestones
          .nextGoal
      ) {
        $("#monthlyReportMilestoneRow").textContent =
          `次の目標：${formatNumber(
            stats.milestones
              .nextGoal
          )}歩`;
      } else {
        $("#monthlyReportMilestoneRow").textContent =
          "すべてのマイルストーンを達成しています！";
      }
    }

    $("#monthlyReportPreview")
      ?.classList.remove(
        "is-hidden"
      );

    $("#monthlyReportPrintActions")
      ?.classList.remove(
        "is-hidden"
      );

    $("#monthlyReportSheetWrapper")
      ?.classList.remove(
        "is-hidden"
      );

    renderMonthlyReportSheet(
      stats,
      participantName,
      targetYm
    );
  }



  // ============================================================
  // Achievements
  // ============================================================

  function renderAchievements() {
    const select =
      $("#achievementParticipantSelect");

    const participantId =
      select?.value ||
      state.postingParticipants[0]
        ?.personId ||
      state.participantCandidates[0]
        ?.personId ||
      "";

    const ym =
      currentYm();

    const records =
      dataRepository
        .loadActive()
        .filter(
          (record) =>
            (
              record.participants ||
              []
            ).some(
              (participant) =>
                participant.participantId ===
                participantId
            )
        );

    const totalSteps =
      records.reduce(
        (total, record) => {
          const participant =
            (
              record.participants ||
              []
            ).find(
              (item) =>
                item.participantId ===
                participantId
            );

          return (
            total +
            Number(
              participant?.steps ||
              0
            )
          );
        },
        0
      );

    const monthSteps =
      records
        .filter(
          (record) =>
            (
              record.postingDate ||
              ""
            ).startsWith(ym)
        )
        .reduce(
          (total, record) => {
            const participant =
              (
                record.participants ||
                []
              ).find(
                (item) =>
                  item.participantId ===
                  participantId
              );

            return (
              total +
              Number(
                participant?.steps ||
                0
              )
            );
          },
          0
        );

    const totalCalories =
      caloriesFromSteps(
        totalSteps
      );

    const monthCalories =
      caloriesFromSteps(
        monthSteps
      );

    const totalQuantity =
      records.reduce(
        (total, record) =>
          total +
          Number(
            record.quantity ||
            0
          ),
        0
      );

    const best =
      Math.max(
        0,
        ...records.map(
          (record) =>
            Number(
              (
                record.participants ||
                []
              ).find(
                (participant) =>
                  participant.participantId ===
                  participantId
              )?.steps ||
              0
            )
        )
      );

    const nextGoal =
      milestoneSteps.find(
        (goal) =>
          goal > totalSteps
      ) ||
      milestoneSteps[
        milestoneSteps.length - 1
      ];

    const previousGoal =
      [...milestoneSteps]
        .reverse()
        .find(
          (goal) =>
            goal <= totalSteps
        ) ||
      0;

    const progress =
      Math.min(
        100,
        Math.max(
          0,
          (
            (totalSteps -
              previousGoal) /
            Math.max(
              1,
              nextGoal -
                previousGoal
            )
          ) *
            100
        )
      );

    const remaining =
      Math.max(
        0,
        nextGoal - totalSteps
      );

    if ($("#achievementMonthSteps")) {
      $("#achievementMonthSteps").textContent =
        formatNumber(
          monthSteps
        );
    }

    if ($("#achievementMonthCalories")) {
      $("#achievementMonthCalories").textContent =
        formatNumber(
          monthCalories
        );
    }

    if ($("#achievementTotalSteps")) {
      $("#achievementTotalSteps").textContent =
        `${formatNumber(
          totalSteps
        )}歩`;
    }

    if ($("#achievementTotalCalories")) {
      $("#achievementTotalCalories").textContent =
        `約${formatNumber(
          totalCalories
        )}kcal`;
    }

    if ($("#achievementCount")) {
      $("#achievementCount").textContent =
        `${records.length}回`;
    }

    if ($("#achievementQuantity")) {
      $("#achievementQuantity").textContent =
        `${formatNumber(
          totalQuantity
        )}部`;
    }

    if ($("#achievementBest")) {
      $("#achievementBest").textContent =
        `${formatNumber(
          best
        )}歩`;
    }

    if ($("#achievementGoalMessage")) {
      $("#achievementGoalMessage").textContent =
        `🌳 ${formatNumber(
          nextGoal
        )}歩まであと${formatNumber(
          remaining
        )}歩！`;
    }

    if ($("#achievementProgressFill")) {
      $("#achievementProgressFill").style.width =
        `${progress}%`;
    }

    if ($("#achievementPercent")) {
      $("#achievementPercent").textContent =
        `${Math.round(
          progress
        )}%`;
    }

    const dailyList =
      $("#achievementDailyList");

    const dailyEmpty =
      $("#achievementDailyEmpty");

    const dailyRecords =
      [...records].sort(
        (a, b) =>
          (b.postingDate || "")
            .localeCompare(
              a.postingDate || ""
            )
      );

    if (dailyList) {
      dailyList.innerHTML =
        dailyRecords
          .map(
            (record) => {
              const participant =
                (
                  record.participants ||
                  []
                ).find(
                  (item) =>
                    item.participantId ===
                    participantId
                );

              const steps =
                Number(
                  participant?.steps ||
                  0
                );

              const calories =
                caloriesFromSteps(
                  steps
                );

              return `
                <article class="history-item">
                  <b>
                    ${escapeHtml(
                      record.postingDate
                    )}
                  </b>

                  <small
                    style="
                      display:block;
                      margin-top:5px;
                    "
                  >
                    👣 ${formatNumber(
                      steps
                    )}歩
                    　
                    🔥 約${formatNumber(
                      calories
                    )}kcal
                  </small>
                </article>
              `;
            }
          )
          .join("");
    }

    dailyEmpty?.classList.toggle(
      "is-hidden",
      dailyRecords.length > 0
    );

    if ($("#milestoneRow")) {
      $("#milestoneRow").innerHTML =
        milestoneSteps
          .map(
            (goal) => `
              <div
                class="
                  milestone
                  ${
                    totalSteps >= goal
                      ? "is-achieved"
                      : "is-locked"
                  }
                "
              >
                <div>
                  ${
                    totalSteps >= goal
                      ? "🌱"
                      : "○"
                  }
                </div>

                <div>
                  ${formatNumber(
                    goal
                  )}歩
                </div>
              </div>
            `
          )
          .join("");
    }
  }

  // ============================================================
  // Authentication actions
  // ============================================================

  async function handleLogin() {
    try {
      if (!window.SeedStudioAuth) {
        throw new Error(
          "Firebase Auth is not ready."
        );
      }

      const authState =
        await window.SeedStudioAuth
          .signIn();

      state.authState =
        authState;

      renderAuthState();

      if (!authState.authorized) {
        alert(
          "Googleログインはできましたが、このアカウントはSeedStudio職員として登録されていません。"
        );

        return;
      }

      try {
        await Promise.all([
          dataRepository
            .reloadFromFirestore(),

          participantRepository
            .reload(),

          masterRepository
            .reload()
        ]);

        renderHome();

        alert(
          "Googleログインが完了しました。"
        );
      } catch (error) {
        console.error(
          "Firestore read failed.",
          error
        );

        alert(
          "Googleログインは成功しました。Firestoreの読み取り権限を確認してください。"
        );
      }
    } catch (error) {
      console.error(
        "Login failed.",
        error
      );

      alert(
        "Googleログインを完了できませんでした。"
      );
    }
  }

  async function handleLogout() {
    try {
      if (window.SeedStudioAuth) {
        await window.SeedStudioAuth.signOut();
      }
    } catch (error) {
      console.error(
        "Logout failed.",
        error
      );
    }

    state.authState = {
      signedIn: false,
      authorized: false,
      user: null,
      staff: null
    };

    state.participantCandidates = [];
    state.participantDirectory = [];
    state.postingParticipants = [];
    state.masterReady = false;
    state.masterError = null;

    dataRepository.mode =
      "auth-required";

    dataRepository.cache =
      dataRepository.loadLocal();

    renderAuthState();
    renderParticipantUI();
    renderHome();
    navigate("home");
  }

  // ============================================================
  // Events
  // ============================================================

  function bindEvents() {
    $("#googleLoginButton")
      ?.addEventListener(
        "click",
        handleLogin
      );

    $("#googleLogoutButton")
      ?.addEventListener(
        "click",
        handleLogout
      );

    $$("[data-nav]").forEach(
      (button) => {
        button.addEventListener(
          "click",
          () => {
            if (button.disabled) {
              return;
            }

            if (
              button.dataset.nav ===
              "register-basic"
            ) {
              resetDraft();
            }

            navigate(
              button.dataset.nav
            );
          }
        );
      }
    );

    $('#postingFlyerManagerAdd')?.addEventListener('click',async()=>{
      if (!state.authState.authorized)return;
      const name=window.prompt('新しいチラシ名を入力');
      if(name===null)return;
      await handleFlyerManagerWrite(()=>window.SeedStudioFirestore.createPostingFlyer(name));
    });

    $("#backButton")
      ?.addEventListener(
        "click",
        goBack
      );

    $("#historyList")
      ?.addEventListener(
        "click",
        (event) => {
          const button =
            event.target.closest(
              ".js-history-detail"
            );

          if (!button) {
            return;
          }

          state.selectedHistoryRecordId =
            button.dataset.postingId ||
            null;

          navigate(
            "history-detail"
          );
        }
      );

    $("#historyDetailEditButton")
      ?.addEventListener(
        "click",
        beginHistoryEdit
      );

    $("#historyDetailDeleteButton")
      ?.addEventListener(
        "click",
        beginHistoryDelete
      );

    $("#historyDeleteConfirmButton")
      ?.addEventListener(
        "click",
        saveHistoryDelete
      );

    $("#historyEditParticipants")
      ?.addEventListener(
        "change",
        (event) => {
          if (!state.editDraft) {
            return;
          }

          if (
            event.target.matches(
              ".js-history-edit-participant"
            )
          ) {
            const id =
              event.target.value;

            const selected =
              new Set(
                state.editDraft
                  .participantIds ||
                []
              );

            if (
              event.target.checked
            ) {
              selected.add(id);

              if (
                !state.editDraft
                  .participantSteps[
                    id
                  ]
              ) {
                state.editDraft
                  .participantSteps[
                    id
                  ] = 0;
              }
            } else {
              selected.delete(id);
            }

            state.editDraft
              .participantIds =
                [...selected];

            renderHistoryEditParticipants();
          }
        }
      );

    $("#historyEditParticipants")
      ?.addEventListener(
        "input",
        (event) => {
          if (
            !state.editDraft ||
            !event.target.matches(
              ".js-history-edit-step"
            )
          ) {
            return;
          }

          state.editDraft
            .participantSteps[
              event.target
                .dataset.id
            ] =
              Number(
                event.target.value ||
                0
              );
        }
      );

    $("#historyEditUndoAreaButton")
      ?.addEventListener(
        "click",
        () => {
          state.editMapPoints.pop();
          drawHistoryEditPolygon();
        }
      );

    $("#historyEditResetAreaButton")
      ?.addEventListener(
        "click",
        () => {
          state.editMapPoints = [];
          drawHistoryEditPolygon();
        }
      );

    $("#historyEditSaveButton")
      ?.addEventListener(
        "click",
        saveHistoryEdit
      );

    $("#participantList")
      ?.addEventListener(
        "change",
        (event) => {
          if (
            !event.target.matches(
              "input"
            )
          ) {
            return;
          }

          event.target
            .closest(
              ".checkbox-row"
            )
            ?.classList.toggle(
              "is-selected",
              event.target.checked
            );

          syncStep1();
        }
      );

    $("#addPostingParticipantButton")
      ?.addEventListener(
        "click",
        openParticipantManager
      );

    $("#closePostingParticipantManagerButton")
      ?.addEventListener(
        "click",
        () => {
          renderParticipantList();
          navigate(
            "register-basic"
          );
        }
      );

    $("#postingParticipantSearch")
      ?.addEventListener(
        "input",
        renderParticipantManagerCandidates
      );

    $("#postingParticipantCandidateList")
      ?.addEventListener(
        "click",
        async (event) => {
          const button =
            event.target.closest(
              ".js-add-posting-participant"
            );

          if (!button) {
            return;
          }

          await handleParticipantToggle(
            button.dataset.personId,
            true,
            button
          );
        }
      );

    $("#postingParticipantCurrentList")
      ?.addEventListener(
        "click",
        async (event) => {
          const button =
            event.target.closest(
              ".js-remove-posting-participant"
            );

          if (!button) {
            return;
          }

          await handleParticipantToggle(
            button.dataset.personId,
            false,
            button
          );
        }
      );

    $("#goToMapButton")
      ?.addEventListener(
        "click",
        () => {
          if (validateStep1()) {
            navigate(
              "register-map"
            );
          }
        }
      );

    $("#locateButton")
      ?.addEventListener(
        "click",
        () =>
          locateCurrentPosition(
            true
          )
      );

    $("#undoPointButton")
      ?.addEventListener(
        "click",
        () => {
          state.mapPoints.pop();
          drawDraftPolygon();
        }
      );

    $("#resetMapButton")
      ?.addEventListener(
        "click",
        () => {
          state.mapPoints = [];
          clearDraftMapGraphics();
        }
      );

    $("#confirmMapButton")
      ?.addEventListener(
        "click",
        () => {
          if (
            state.mapPoints.length <
            3
          ) {
            return;
          }

          state.draft.area = {
            type:
              "Polygon",

            coordinates:
              state.mapPoints.map(
                ([lng, lat]) => [
                  lng,
                  lat
                ]
              )
          };

          navigate(
            "register-result"
          );
        }
      );

    $("#quantityInput")
      ?.addEventListener(
        "input",
        () => {
          renderQuantityFlyerPreview();
          renderConfirm();
        }
      );

    $("#saveRecordButton")
      ?.addEventListener(
        "click",
        saveRecord
      );

    $("#viewHistoryButton")
      ?.addEventListener(
        "click",
        () =>
          navigate("history")
      );

    $("#registerAnotherButton")
      ?.addEventListener(
        "click",
        () => {
          resetDraft();
          navigate(
            "register-basic"
          );
        }
      );

    $("#achievementParticipantSelect")
      ?.addEventListener(
        "change",
        renderAchievements
      );

    $("#monthlyReportMonthInput")
      ?.addEventListener(
        "change",
        renderMonthlyReportParticipantSelect
      );

    $("#monthlyReportParticipantSelect")
      ?.addEventListener(
        "change",
        hideMonthlyReportPreview
      );

    $("#monthlyReportPreviewButton")
      ?.addEventListener(
        "click",
        renderMonthlyReportPreview
      );

    $("#monthlyReportPrintButton")
      ?.addEventListener(
        "click",
        printMonthlyReport
      );

    window.addEventListener(
      "afterprint",
      () => {
        document.body.classList.remove(
          "is-printing-monthly-report"
        );

        updateMonthlyReportTemplateScale();
      }
    );


    window.addEventListener(
      "online",
      async () => {
        if (
          !state.authState.authorized
        ) {
          return;
        }

        try {
          const result =
            await dataRepository
              .syncPending();

          if (
            result.synced > 0
          ) {
            renderHome();
            renderHistory();
            renderAchievements();
          }
        } catch (error) {
          console.warn(
            "Online pending sync failed.",
            error
          );
        }
      }
    );
  }

  // ============================================================
  // Auth observer
  // ============================================================

  function startAuthObserver() {
    if (!window.SeedStudioAuth) {
      return;
    }

    window.SeedStudioAuth.observe(
      async (authState) => {
        const previousUid =
          state.authState
            ?.user
            ?.uid;

        state.authState =
          authState;

        renderAuthState();

        if (
          authState.authorized &&
          authState.user?.uid &&
          authState.user.uid !==
            previousUid
        ) {
          try {
            await Promise.all([
              dataRepository
                .reloadFromFirestore(),

              participantRepository
                .reload(),

              masterRepository
                .reload()
            ]);

            renderHome();
          } catch (error) {
            console.warn(
              "Firestore reload after auth failed.",
              error
            );
          }
        }
      }
    );
  }

  // ============================================================
  // Initialization
  // ============================================================

  async function init() {
    console.log(
      "SeedStudio Posting initializing..."
    );

    renderMasters();
    resetDraft();
    bindEvents();

    setRegistrationAvailability(
      false
    );

    try {
      await dataRepository.initialize();
    } catch (error) {
      console.error(
        "Repository initialization error.",
        error
      );

      showAuthError(
        "認証状態の確認に失敗しました。"
      );
    }

    startAuthObserver();

    renderAuthState();
    renderParticipantUI();
    renderHome();
    navigate("home");

    console.log(
      "SeedStudio Posting ready."
    );
  }

  document.getElementById("historyEditStaff")?.addEventListener("change", () => {
    if(!state.editDraft)return;
    changeStaffLead(state.editDraft, $("#historyEditStaff"),
      "#historyStaffCollaborators", renderHistoryStaffCollaborators);
  });
  document.getElementById("historyStaffCollaborators")?.addEventListener("change",()=>{
    if(!state.editDraft)return;const lead=$("#historyEditStaff").value;
    state.editDraft.staffIds=selectedStaffIds(lead, selectedCollaboratorIds("#historyStaffCollaborators"), state.editDraft.staffIds);
    limitStaffCollaborators("#historyStaffCollaborators", state.editDraft.staffIds);
  });
  document.getElementById("staffSelect")?.addEventListener("change", () => {
    if(!state.draft)return;
    changeStaffLead(state.draft, $("#staffSelect"),
      "#postingStaffCollaborators", renderStaffCollaborators);
  });
  document.getElementById("postingStaffCollaborators")?.addEventListener("change", () => {
    if(!state.draft)return;const lead=$("#staffSelect").value;
    state.draft.staffIds=selectedStaffIds(lead, selectedCollaboratorIds("#postingStaffCollaborators"), state.draft.staffIds);
    limitStaffCollaborators("#postingStaffCollaborators", state.draft.staffIds);
  });
  document.getElementById("activityTypeSelect")?.addEventListener("change", selectActivityType);
  document.getElementById("staffStepsInput")?.addEventListener("input", renderConfirm);
  document.addEventListener(
    "DOMContentLoaded",
    () => {
      init().catch(
        (error) => {
          console.error(
            "SeedStudio Posting initialization failed.",
            error
          );

          state.authState = {
            signedIn: false,
            authorized: false,
            user: null,
            staff: null
          };

          showAuthError(
            "初期化に失敗しました。"
          );

          renderHome();
          navigate("home");
        }
      );
    }
  );
})();