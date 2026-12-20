import styles from "./styles.css";

// Home Assistant VacuumEntityFeature flags.
const VACUUM_FEATURE = {
  PAUSE: 4,
  STOP: 8,
  RETURN_HOME: 16,
  START: 8192,
  CLEAN_AREA: 16384,
};
// Do not attribute a later clean started elsewhere to this card's request.
const JOB_START_WINDOW_MS = 30_000;
const isMapControlEvent = (event) =>
  !!event.target?.closest?.("button, a, input, select, textarea");

export class VacuumAreasCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._index = 0;
    this._selected = new Set();
    this._jobs = new Map();
    this._metadata = null;
    this._roomsError = false;
    this._roomKey = null;
    this._request = 0;
    this._busy = false;
    this.shadowRoot.innerHTML = `
        <style>${styles}</style>
        <ha-card>
          <div class="tabs" role="tablist" aria-label="Vacuums"></div>
          <div class="body" id="vacuum-panel" role="tabpanel">
            <div class="map">
              <div class="map-viewer" role="group" aria-label="Vacuum map. Pinch to zoom." tabindex="0">
                <img alt="" hidden>
                <div class="map-empty">
                  <span>Map unavailable</span>
                  <button class="map-retry" type="button" hidden>Retry map</button>
                </div>
              </div>
            </div>
            <div class="panel">
              <div class="status">
                <ha-icon icon="mdi:robot-vacuum"></ha-icon>
                <div class="status-copy"><strong></strong><span></span></div>
                <button class="maintenance" type="button" hidden>
                  <ha-icon icon="mdi:robot-vacuum-alert" aria-hidden="true"></ha-icon>
                  <span></span>
                </button>
                <button class="details" type="button" aria-label="Vacuum details" title="Vacuum details">
                  <ha-icon icon="mdi:dots-horizontal" aria-hidden="true"></ha-icon>
                </button>
              </div>
              <div class="rooms-head">
                <strong>Rooms</strong>
                <button class="selection-toggle" type="button">
                  <ha-icon icon="mdi:select-all" aria-hidden="true"></ha-icon>
                  <span>Select all</span>
                </button>
              </div>
              <div class="rooms"></div>
              <div class="actions">
                <button class="start" type="button">
                  <ha-icon icon="mdi:play" aria-hidden="true"></ha-icon>
                  <span>Clean all rooms</span>
                </button>
                <button class="stop" type="button">
                  <ha-icon icon="mdi:stop" aria-hidden="true"></ha-icon>
                  <span>Stop</span>
                </button>
                <button class="dock" type="button">
                  <ha-icon icon="mdi:home-import-outline" aria-hidden="true"></ha-icon>
                  <span>Dock</span>
                </button>
              </div>
              <div class="feedback" role="status" aria-live="polite"></div>
            </div>
          </div>
        </ha-card>`;
    this._tabs = this.shadowRoot.querySelector(".tabs");
    this._body = this.shadowRoot.querySelector(".body");
    this._mapContainer = this.shadowRoot.querySelector(".map");
    this._mapViewer = this.shadowRoot.querySelector(".map-viewer");
    this._map = this.shadowRoot.querySelector(".map img");
    this._mapEmpty = this.shadowRoot.querySelector(".map-empty");
    this._mapRetryButton = this.shadowRoot.querySelector(".map-retry");
    this._map.addEventListener("error", () => {
      if (!this._map.hasAttribute("src")) return;
      this._failedMapSrc = this._map.getAttribute("src");
      this._map.hidden = true;
      this._mapViewer.tabIndex = -1;
      this._mapEmpty.hidden = false;
      this._mapRetryButton.hidden = false;
    });
    this._mapRetryButton.addEventListener("click", () => this._retryMap());
    this._zoom = 1;
    this._pan = { x: 0, y: 0 };
    this._pointers = new Map();
    this._onResize = () => this._applyMapTransform();
    this._statusName = this.shadowRoot.querySelector(".status strong");
    this._statusDetail = this.shadowRoot.querySelector(".status span");
    this._maintenance = this.shadowRoot.querySelector(".maintenance");
    this._maintenanceCount = this._maintenance.querySelector("span");
    this._rooms = this.shadowRoot.querySelector(".rooms");
    this._selectionToggle = this.shadowRoot.querySelector(".selection-toggle");
    this._selectionIcon = this._selectionToggle.querySelector("ha-icon");
    this._selectionLabel = this._selectionToggle.querySelector("span");
    this._start = this.shadowRoot.querySelector(".start");
    this._startIcon = this._start.querySelector("ha-icon");
    this._startLabel = this._start.querySelector("span");
    this._stop = this.shadowRoot.querySelector(".stop");
    this._dock = this.shadowRoot.querySelector(".dock");
    this._feedback = this.shadowRoot.querySelector(".feedback");
    this._maintenance.addEventListener("click", () => {
      const path = this._config.maintenance?.navigation_path;
      if (!path || window.location.pathname === path) return;
      const from =
        window.location.pathname +
        window.location.search +
        window.location.hash;
      window.history.pushState({ from }, "", path);
      window.dispatchEvent(
        new CustomEvent("location-changed", {
          bubbles: true,
          composed: true,
          detail: { replace: false },
        }),
      );
    });
    this._mapViewer.addEventListener("pointerdown", (event) =>
      this._pointerDown(event),
    );
    this._mapViewer.addEventListener("pointermove", (event) =>
      this._pointerMove(event),
    );
    this._mapViewer.addEventListener("pointerup", (event) =>
      this._pointerUp(event),
    );
    this._mapViewer.addEventListener("pointercancel", (event) =>
      this._pointerUp(event),
    );
    this._mapViewer.addEventListener("dblclick", (event) => {
      if (!isMapControlEvent(event)) this._resetMap();
    });
    this._mapViewer.addEventListener(
      "wheel",
      (event) => {
        if (!event.ctrlKey || this._map.hidden || isMapControlEvent(event))
          return;
        event.preventDefault();
        this._zoomAt(
          event.clientX,
          event.clientY,
          Math.exp(-event.deltaY / 300),
        );
      },
      { passive: false },
    );
    this._mapViewer.addEventListener("keydown", (event) => {
      if (isMapControlEvent(event)) return;
      if (event.key === "0") this._resetMap();
      else if (event.key === "+" || event.key === "=")
        this._zoomAt(null, null, 1.35);
      else if (event.key === "-") this._zoomAt(null, null, 1 / 1.35);
      else return;
      event.preventDefault();
    });
    this._selectionToggle.addEventListener("click", () => {
      const rooms = this._metadata?.[this._index] || [];
      if (this._selected.size) this._selected.clear();
      else this._selected = new Set(rooms.map((room) => room.id));
      this._setFeedback("");
      this._updateSelection();
    });
    this._start.addEventListener("click", () =>
      this._perform(this._primaryAction),
    );
    this._stop.addEventListener("click", () => this._perform("stop"));
    this._dock.addEventListener("click", () => this._perform("return_to_base"));
    this.shadowRoot.querySelector(".details").addEventListener("click", () => {
      this.dispatchEvent(
        new CustomEvent("hass-more-info", {
          bubbles: true,
          composed: true,
          detail: { entityId: this._config.vacuums[this._index].entity },
        }),
      );
    });
  }

  setConfig(config) {
    const validVacuum = (item) =>
      item &&
      typeof item.entity === "string" &&
      item.entity.startsWith("vacuum.") &&
      (item.map === undefined ||
        (typeof item.map === "string" && /^image\.\w+$/.test(item.map))) &&
      (item.battery === undefined || typeof item.battery === "string") &&
      (item.name === undefined || typeof item.name === "string");
    if (
      !Array.isArray(config?.vacuums) ||
      !config.vacuums.length ||
      !config.vacuums.every(validVacuum)
    ) {
      throw new Error(
        "Each vacuum needs a vacuum entity. If supplied, map must be an image entity.",
      );
    }
    if (
      config.map_position !== undefined &&
      !["auto", "bottom"].includes(config.map_position)
    ) {
      throw new Error("map_position must be auto or bottom.");
    }
    if (
      config.maintenance &&
      (typeof config.maintenance.entity !== "string" ||
        typeof config.maintenance.navigation_path !== "string" ||
        !/^\/(?!\/)/.test(config.maintenance.navigation_path))
    ) {
      throw new Error("maintenance needs an entity and local navigation_path.");
    }
    if (
      config.full_view !== undefined &&
      typeof config.full_view !== "boolean"
    ) {
      throw new Error("full_view must be a boolean.");
    }
    this._config = config;
    this.toggleAttribute("full-view", config.full_view === true);
    // Keep keyboard navigation in the same order as the visible controls.
    if (config.map_position === "bottom") this._body.append(this._mapContainer);
    else this._body.prepend(this._mapContainer);
    this._index = 0;
    this._selected.clear();
    this._jobs.clear();
    this._resetVacuumMap();
    this._metadata = null;
    this._roomsError = false;
    this._roomKey = null;
    this._request++;
    this._tabs.replaceChildren();
    config.vacuums.forEach((item, index) => {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = "tab";
      tab.setAttribute("role", "tab");
      tab.id = `vacuum-tab-${index}`;
      tab.setAttribute("aria-controls", "vacuum-panel");
      tab.textContent = item.name || item.entity;
      tab.addEventListener("click", () => this._selectVacuum(index));
      tab.addEventListener("keydown", (event) => {
        const count = this._config.vacuums.length;
        const next =
          event.key === "ArrowRight"
            ? (index + 1) % count
            : event.key === "ArrowLeft"
              ? (index - 1 + count) % count
              : event.key === "Home"
                ? 0
                : event.key === "End"
                  ? count - 1
                  : null;
        if (next === null) return;
        event.preventDefault();
        this._selectVacuum(next);
        this._tabs.children[next].focus();
      });
      this._tabs.append(tab);
    });
    this._render();
    this._loadRooms();
  }

  set hass(hass) {
    const previous = this._hass;
    const connectionChanged = previous?.connection !== hass?.connection;
    if (connectionChanged) {
      this._metadata = null;
      this._roomsError = false;
      this._roomKey = null;
      this._request++;
    }
    this._hass = hass;
    const active = this._config?.vacuums[this._index];
    const before = previous?.states;
    const after = hass?.states;
    const changed = (id) => id && before?.[id] !== after?.[id];
    if (
      !previous ||
      connectionChanged ||
      (active &&
        ([active.entity, active.battery, this._config.maintenance?.entity].some(
          changed,
        ) ||
          this._config.vacuums.some(
            (item) => !item.name && changed(item.entity),
          )))
    ) {
      this._render();
    } else if (changed(active?.map)) {
      this._renderMap(active);
    }
    this._loadRooms();
  }

  connectedCallback() {
    window.addEventListener("resize", this._onResize);
    this._applyMapTransform();
  }
  disconnectedCallback() {
    window.removeEventListener("resize", this._onResize);
  }

  getCardSize() {
    return 8;
  }
  getGridOptions() {
    return { columns: "full" };
  }

  _selectVacuum(index) {
    if (this._busy || index === this._index) return;
    this._index = index;
    this._selected.clear();
    this._resetVacuumMap();
    this._setFeedback("");
    this._render();
  }

  async _loadRooms() {
    const hass = this._hass;
    const vacuums = this._config?.vacuums;
    if (!vacuums || !hass?.callWS || this._metadata) return;

    const request = ++this._request;
    this._metadata = Array(vacuums.length);
    const names = hass
      .callWS({ type: "config/area_registry/list" })
      .then(
        (areas) =>
          new Map(
            areas.map(({ area_id, name, icon }) => [
              area_id,
              { name, icon: icon || "mdi:home-outline" },
            ]),
          ),
      )
      .catch(() => {
        if (request === this._request) {
          this._roomsError = true;
          this._setFeedback(
            "Rooms unavailable. Check the robot controls.",
            true,
          );
          this._renderRooms();
        }
        return null;
      });
    await Promise.all(
      vacuums.map(async ({ entity }, index) => {
        const [areas, entry] = await Promise.all([
          names,
          hass
            .callWS({ type: "config/entity_registry/get", entity_id: entity })
            .catch(() => null),
        ]);
        if (request !== this._request || !areas) return;
        this._metadata[index] = entry
          ? Object.keys(entry.options?.vacuum?.area_mapping || {})
              .filter((id) => areas.has(id))
              .map((id) => ({ id, ...areas.get(id) }))
              .sort((a, b) => a.name.localeCompare(b.name))
          : null;
        if (this._index === index) this._renderRooms();
      }),
    );
  }

  _retryRooms() {
    this._metadata = null;
    this._roomsError = false;
    this._roomKey = null;
    this._setFeedback("");
    const reload = this._loadRooms();
    this._renderRooms();
    return reload;
  }

  _retryMap() {
    this._mapRetry++;
    this._failedMapSrc = null;
    this._renderMap(this._config.vacuums[this._index]);
  }

  _label(item) {
    return (
      item.name ||
      this._hass?.states?.[item.entity]?.attributes?.friendly_name ||
      item.entity
    );
  }

  _render() {
    if (!this._config) return;
    const item = this._config.vacuums[this._index];
    [...this._tabs.children].forEach((tab, index) => {
      tab.setAttribute("aria-selected", String(index === this._index));
      tab.tabIndex = index === this._index ? 0 : -1;
      tab.textContent = this._label(this._config.vacuums[index]);
    });
    this._body.setAttribute("aria-labelledby", `vacuum-tab-${this._index}`);
    const state = this._hass?.states?.[item.entity];
    const battery = this._hass?.states?.[item.battery]?.state;
    const detail =
      state?.state && !["unknown", "unavailable"].includes(state.state)
        ? state.state
            .replaceAll("_", " ")
            .replace(/^./, (char) => char.toUpperCase())
        : "Unavailable";
    this._statusName.textContent = detail;
    this._statusDetail.textContent = /^\d+(\.\d+)?$/.test(battery || "")
      ? `${Math.round(Number(battery))}% battery`
      : item.battery
        ? "Battery unavailable"
        : "";
    const upkeep = this._config.maintenance;
    const upkeepCount = Number(this._hass?.states?.[upkeep?.entity]?.state);
    this._maintenance.hidden =
      !upkeep || !Number.isFinite(upkeepCount) || upkeepCount <= 0;
    if (!this._maintenance.hidden) {
      this._maintenanceCount.textContent = String(upkeepCount);
      this._maintenance.setAttribute(
        "aria-label",
        `${upkeepCount} vacuum upkeep ${upkeepCount === 1 ? "item" : "items"}`,
      );
      this._maintenance.title = "Vacuum upkeep";
    }
    this._renderMap(item);
    this._renderRooms();
  }

  _resetVacuumMap() {
    const item = this._config.vacuums[this._index];
    this._mapContainer.hidden = !item.map;
    this.toggleAttribute(
      "stacked",
      !item.map || this._config.map_position === "bottom",
    );
    this._mapBaseSrc = "";
    this._mapRetry = 0;
    this._failedMapSrc = null;
    this._resetMap();
  }

  _renderMap(item) {
    const map = item.map && this._hass?.states?.[item.map];
    const picture = map?.attributes?.entity_picture;
    const baseSrc = picture
      ? picture +
        (picture.includes("?") ? "&" : "?") +
        "state=" +
        encodeURIComponent(map.state)
      : "";
    if (baseSrc !== this._mapBaseSrc) {
      this._mapBaseSrc = baseSrc;
      this._mapRetry = 0;
      this._failedMapSrc = null;
    }
    const src = baseSrc
      ? `${baseSrc}${this._mapRetry ? `&retry=${this._mapRetry}` : ""}`
      : "";
    if (src && this._map.getAttribute("src") !== src) this._map.src = src;
    if (!src) this._map.removeAttribute("src");
    const hasMap = !!src && src !== this._failedMapSrc;
    this._map.hidden = !hasMap;
    this._mapEmpty.hidden = hasMap;
    this._mapRetryButton.hidden = !src || hasMap;
    this._mapViewer.tabIndex = hasMap ? 0 : -1;
    this._mapViewer.setAttribute(
      "aria-label",
      `${this._label(item)} map. Pinch to zoom; double tap to reset.`,
    );
  }

  _point(x, y) {
    const rect = this._mapViewer.getBoundingClientRect();
    return {
      x: x - rect.left - rect.width / 2,
      y: y - rect.top - rect.height / 2,
    };
  }

  _startPinch() {
    const [a, b] = [...this._pointers.values()];
    const first = this._point(a.x, a.y);
    const second = this._point(b.x, b.y);
    this._pinch = {
      distance: Math.hypot(first.x - second.x, first.y - second.y),
      zoom: this._zoom,
      pan: { ...this._pan },
      center: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
    };
  }

  _pointerDown(event) {
    if (
      this._map.hidden ||
      !this._map.getAttribute("src") ||
      isMapControlEvent(event) ||
      (event.pointerType === "mouse" && event.button !== 0)
    )
      return;
    this._mapViewer.setPointerCapture(event.pointerId);
    this._pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (this._pointers.size === 2) this._startPinch();
    else
      this._drag = {
        x: event.clientX,
        y: event.clientY,
        pan: { ...this._pan },
      };
  }

  _pointerMove(event) {
    if (!this._pointers.has(event.pointerId)) return;
    this._pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (this._pointers.size === 2 && this._pinch?.distance) {
      const [a, b] = [...this._pointers.values()];
      const first = this._point(a.x, a.y);
      const second = this._point(b.x, b.y);
      const center = {
        x: (first.x + second.x) / 2,
        y: (first.y + second.y) / 2,
      };
      this._zoom = Math.max(
        1,
        Math.min(
          3,
          (this._pinch.zoom *
            Math.hypot(first.x - second.x, first.y - second.y)) /
            this._pinch.distance,
        ),
      );
      const ratio = this._zoom / this._pinch.zoom;
      this._pan = {
        x: center.x + (this._pinch.pan.x - this._pinch.center.x) * ratio,
        y: center.y + (this._pinch.pan.y - this._pinch.center.y) * ratio,
      };
      this._applyMapTransform();
    } else if (this._pointers.size === 1 && this._zoom > 1) {
      this._pan = {
        x: this._drag.pan.x + event.clientX - this._drag.x,
        y: this._drag.pan.y + event.clientY - this._drag.y,
      };
      this._applyMapTransform();
    }
  }

  _pointerUp(event) {
    this._pointers.delete(event.pointerId);
    this._pinch = null;
    const remaining = [...this._pointers.values()][0];
    if (remaining) this._drag = { ...remaining, pan: { ...this._pan } };
  }

  _zoomAt(clientX, clientY, factor) {
    const point =
      clientX === null ? { x: 0, y: 0 } : this._point(clientX, clientY);
    const previous = this._zoom;
    this._zoom = Math.max(1, Math.min(3, this._zoom * factor));
    const ratio = this._zoom / previous;
    this._pan = {
      x: point.x + (this._pan.x - point.x) * ratio,
      y: point.y + (this._pan.y - point.y) * ratio,
    };
    this._applyMapTransform();
  }

  _resetMap() {
    this._zoom = 1;
    this._pan = { x: 0, y: 0 };
    this._pointers.clear();
    this._pinch = null;
    this._applyMapTransform();
  }

  _applyMapTransform() {
    if (this._mapContainer.hidden) return;
    const base =
      Number.parseFloat(
        getComputedStyle(this._mapViewer).getPropertyValue("--base-scale"),
      ) || 1;
    const scale = base * this._zoom;
    if (this._zoom === 1) this._pan = { x: 0, y: 0 };
    const maxX = Math.max(0, ((scale - 1) * this._mapViewer.clientWidth) / 2);
    const maxY = Math.max(0, ((scale - 1) * this._mapViewer.clientHeight) / 2);
    this._pan.x = Math.max(-maxX, Math.min(maxX, this._pan.x));
    this._pan.y = Math.max(-maxY, Math.min(maxY, this._pan.y));
    this._map.style.transform = `translate3d(${this._pan.x}px, ${this._pan.y}px, 0) scale(${scale})`;
    this._mapViewer.classList.toggle("zoomed", this._zoom > 1.01);
  }

  _renderRooms() {
    const mapped = this._metadata?.[this._index];
    const rooms = mapped || [];
    const failed = this._roomsError || mapped === null;
    const key = `${this._index}:${failed ? "error" : mapped ? "ready" : "loading"}`;
    if (key !== this._roomKey) {
      this._roomKey = key;
      this._rooms.replaceChildren();
      if (!rooms.length) {
        const hint = document.createElement("div");
        hint.className = "hint";
        const message = document.createElement("span");
        message.textContent = failed
          ? "Rooms unavailable"
          : mapped
            ? "No mapped rooms"
            : "Loading rooms…";
        hint.append(message);
        if (failed) {
          const retry = document.createElement("button");
          retry.type = "button";
          retry.className = "rooms-retry";
          retry.textContent = "Retry";
          retry.addEventListener("click", () => this._retryRooms());
          hint.append(retry);
        }
        this._rooms.append(hint);
      }
      for (const room of rooms) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "room";
        button.dataset.areaId = room.id;
        const icon = document.createElement("span");
        icon.className = "room-icon";
        const glyph = document.createElement("ha-icon");
        glyph.icon = room.icon;
        glyph.setAttribute("aria-hidden", "true");
        icon.append(glyph);
        const name = document.createElement("span");
        name.className = "room-name";
        name.textContent = room.name;
        const check = document.createElement("ha-icon");
        check.className = "room-check";
        check.icon = "mdi:check-circle";
        check.setAttribute("aria-hidden", "true");
        button.append(icon, name, check);
        button.addEventListener("click", () => {
          if (this._selected.has(room.id)) this._selected.delete(room.id);
          else this._selected.add(room.id);
          this._setFeedback("");
          this._updateSelection();
        });
        this._rooms.append(button);
      }
    }
    this._updateSelection();
  }

  _updateSelection() {
    const entity = this._config.vacuums[this._index].entity;
    const vacuum = this._hass?.states?.[entity];
    const state = vacuum?.state;
    const features = Number(vacuum?.attributes?.supported_features) || 0;
    const ready = state === "idle" || state === "docked";
    const cleaning = state === "cleaning" || state === "paused";
    const job = this._jobs.get(entity);
    if (
      job &&
      !job.running &&
      Date.now() - job.requestedAt > JOB_START_WINDOW_MS
    )
      this._jobs.delete(entity);
    const currentJob = this._jobs.get(entity);
    if (currentJob && cleaning) currentJob.running = true;
    if (currentJob?.running && ["idle", "docked", "returning"].includes(state))
      this._jobs.delete(entity);
    const activeAreas = cleaning ? this._jobs.get(entity)?.areas : null;
    const action =
      state === "cleaning"
        ? "pause"
        : ready && this._selected.size
          ? "clean_area"
          : "start";
    const feature =
      action === "pause"
        ? VACUUM_FEATURE.PAUSE
        : action === "start"
          ? VACUUM_FEATURE.START
          : VACUUM_FEATURE.CLEAN_AREA;
    for (const button of this._rooms.querySelectorAll("button.room")) {
      button.setAttribute(
        "aria-pressed",
        String(
          ready
            ? this._selected.has(button.dataset.areaId)
            : !!activeAreas?.has(button.dataset.areaId),
        ),
      );
      button.disabled = !ready || !!this._busy;
    }
    for (const tab of this._tabs.children) tab.disabled = !!this._busy;
    const rooms = this._metadata?.[this._index] || [];
    this._selectionToggle.hidden = !rooms.length || !ready;
    this._selectionToggle.disabled = this._busy;
    this._selectionIcon.icon = this._selected.size
      ? "mdi:close"
      : "mdi:select-all";
    this._selectionLabel.textContent = this._selected.size
      ? "Clear selection"
      : "Select all";
    this._primaryAction = action;
    this._start.disabled =
      this._busy ||
      !(features & feature) ||
      !(ready || state === "cleaning" || state === "paused");
    this._startIcon.icon = action === "pause" ? "mdi:pause" : "mdi:play";
    let label = this._selected.size
      ? `Clean ${this._selected.size} ${this._selected.size === 1 ? "room" : "rooms"}`
      : "Clean all rooms";
    if (state === "cleaning") label = "Pause";
    if (state === "paused") label = "Resume cleaning";
    if (state === "returning") label = "Returning to dock";
    if (state === "unknown" || state === "unavailable" || !state)
      label = "Vacuum unavailable";
    this._startLabel.textContent = this._busy ? "Sending…" : label;
    this._stop.hidden =
      !["cleaning", "paused"].includes(state) ||
      !(features & VACUUM_FEATURE.STOP);
    this._stop.disabled = this._busy;
    this._dock.hidden =
      !state ||
      ["docked", "returning", "unknown", "unavailable"].includes(state) ||
      !(features & VACUUM_FEATURE.RETURN_HOME);
    this._dock.disabled = this._busy;
  }

  async _perform(service) {
    if (
      this._busy ||
      !["clean_area", "start", "pause", "stop", "return_to_base"].includes(
        service,
      ) ||
      (service === "clean_area" && !this._selected.size)
    )
      return;
    const index = this._index;
    const vacuum = this._config.vacuums[this._index].entity;
    const ids = [...this._selected];
    const resuming = this._hass?.states?.[vacuum]?.state === "paused";
    this._busy = true;
    this._renderRooms();
    try {
      await this._hass.callService(
        "vacuum",
        service,
        service === "clean_area" ? { cleaning_area_id: ids } : {},
        { entity_id: vacuum },
      );
      if (service === "clean_area") {
        this._jobs.set(vacuum, {
          areas: new Set(ids),
          requestedAt: Date.now(),
          running: false,
        });
        if (this._index === index) this._selected.clear();
      }
      if (service === "stop" || service === "return_to_base")
        this._jobs.delete(vacuum);
      if (service === "start" && !resuming) this._jobs.delete(vacuum);
      this._setFeedback(
        service === "clean_area"
          ? `Cleaning ${ids.length} ${ids.length === 1 ? "room" : "rooms"} requested.`
          : service === "return_to_base"
            ? "Return to dock requested."
            : service === "stop"
              ? "Stop requested. Choose rooms when the vacuum is idle."
              : service === "pause"
                ? "Pause requested."
                : resuming
                  ? "Resume requested."
                  : "Cleaning requested.",
      );
    } catch (_) {
      this._setFeedback(
        service === "clean_area"
          ? "Could not start cleaning. Check the robot details."
          : "Could not control the vacuum. Try again.",
        true,
      );
    } finally {
      this._busy = false;
      this._renderRooms();
    }
  }

  _setFeedback(message, error = false) {
    this._feedback.textContent = message;
    this._feedback.classList.toggle("error", error);
  }
}
