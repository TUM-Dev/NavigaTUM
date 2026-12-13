import type { Event, IControl, Map as MapLibreMap } from "maplibre-gl";
import { Evented } from "maplibre-gl";
import type { FloorControlLabels } from "~/composables/mapLayers";

interface FloorLevel {
  readonly id: number;
  readonly label: string;
}

interface FloorLevelChangedEvent extends Event<"level-changed"> {
  readonly level: number | null;
}

// Mirrors `--map-ctrl-button-size` in assets/css/main.css.
const CTRL_BUTTON_PX = 48;

// All available floor levels globally
export const FLOOR_LEVELS: readonly FloorLevel[] = [
  { id: 6, label: "6" },
  { id: 5, label: "5" },
  { id: 4, label: "4" },
  { id: 3, label: "3" },
  { id: 2, label: "2" },
  { id: 1, label: "1" },
  { id: 0, label: "EG" },
  { id: -1, label: "-1" },
] as const;

// `map/martin/indoor/generate.sh` bakes these levels, plus every level a room is mapped on.
const INDOOR_TILESET_LEVELS: ReadonlySet<number> = new Set([-2, -1, 0, 1, 2, 3, 4, 5, 6, 7]);

export class FloorControl
  extends Evented<{ "level-changed": FloorLevelChangedEvent }>
  implements IControl
{
  private readonly container: HTMLDivElement;
  private readonly floor_list: HTMLDivElement;
  private resize_observer: ResizeObserver | undefined;
  private map: MapLibreMap | undefined;
  /* Optional restriction of available floors */
  private availableFloors: Set<number> = new Set();
  private levels: readonly FloorLevel[] = FLOOR_LEVELS;
  /* Whether the user has explicitly collapsed the widget via the toggle button */
  private _userCollapsed = false;
  private readonly labels: FloorControlLabels;
  /* The vertical and horizontal open/collapse buttons; CSS shows at most one of them */
  private readonly toggles: readonly HTMLButtonElement[];

  constructor(labels: FloorControlLabels) {
    super();
    this.labels = labels;

    this.container = document.createElement("div");
    this.container.classList.add("maplibregl-ctrl-group");
    this.container.classList.add("maplibregl-ctrl");
    this.container.classList.add("floor-ctrl");
    this.container.setAttribute("data-faro-user-action-name", "floor-control");

    // vertical open/collapse button
    const verticalOpenClose = document.createElement("button");
    verticalOpenClose.classList.add("vertical-oc");
    verticalOpenClose.innerHTML = `<span id="vertical-oc-text" class="text-base font-medium">∅</span><span class="arrow" aria-hidden="true">▲</span>`;

    // horizontal (primarily on mobile)
    const horizontalOpenClose = document.createElement("button");
    horizontalOpenClose.classList.add("horizontal-oc");
    horizontalOpenClose.innerHTML = `<span id="horizontal-oc-text" class="text-base font-medium">∅</span><span class="arrow" aria-hidden="true">❯</span>`;

    this.toggles = [verticalOpenClose, horizontalOpenClose];
    for (const toggle of this.toggles) {
      toggle.type = "button";
      toggle.setAttribute("aria-controls", "floor-list");
      toggle.setAttribute("aria-label", labels.toggle(null));
      toggle.setAttribute("aria-expanded", "true");
      toggle.addEventListener("click", () => {
        this._setClosed(!this.container.classList.contains("closed"));
        this._userCollapsed = this.container.classList.contains("closed");
      });
    }

    this.floor_list = document.createElement("div");
    this.floor_list.id = "floor-list";
    this.floor_list.setAttribute("role", "group");
    this.floor_list.setAttribute("aria-label", labels.floors);

    this.container.appendChild(horizontalOpenClose);
    this.container.appendChild(this.floor_list);
    this.container.appendChild(verticalOpenClose);

    this._renderFloorButtons();
  }

  onAdd(map: MapLibreMap): HTMLDivElement {
    this.map = map;

    // To change on `fullscreen` click on mobile, we need to
    // observe window size changes
    if (ResizeObserver) {
      this.resize_observer = new ResizeObserver(() => {
        this._recalculateLayout(this.floor_list.children.length);
      });
      // Use the map's container element
      const mapContainer = map.getContainer();
      if (mapContainer) this.resize_observer.observe(mapContainer);
    }

    return this.container;
  }

  onRemove(): void {
    this.container.remove();
    this.resize_observer?.disconnect();
    this.map = undefined;
  }

  setAvailableFloors(levels: number[]): void {
    this.availableFloors = new Set(levels);
    const extra = levels
      .filter((level) => !FLOOR_LEVELS.some((l) => l.id === level))
      .map((level) => ({ id: level, label: String(level) }));
    this.levels = [...FLOOR_LEVELS, ...extra].sort((a, b) => b.id - a.id);
    this._userCollapsed = false;

    this._renderFloorButtons();
  }

  private _renderFloorButtons(): void {
    this.floor_list.innerHTML = "";

    // Render buttons for each floor level
    for (const level of this.levels) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.classList.add("text-base", "font-medium");
      btn.textContent = level.label;
      if (level.id === 0) btn.setAttribute("aria-label", this.labels.groundFloor);
      FloorControl._markActive(btn, false);
      const isAvailable = this.availableFloors.size === 0 || this.availableFloors.has(level.id);

      if (!isAvailable) {
        // Really disabled, so it leaves the tab order and is announced as unavailable. Dimmed rather
        // than recoloured, so the label keeps the theme's text colour on both control backgrounds.
        btn.disabled = true;
        btn.style.opacity = "0.5";
        btn.style.cursor = "not-allowed";
      }

      btn.addEventListener("click", () => {
        if (!isAvailable) return;
        this.setLevel(level.id);
        // Only collapse on selection in horizontal mode; on larger devices keep it open
        // for quick floor switching.
        if (this.container.classList.contains("horizontal")) {
          this._setClosed(true);
        }
      });
      this.floor_list.appendChild(btn);
    }

    // Add "hide all" button
    const hideBtn = document.createElement("button");
    hideBtn.type = "button";
    hideBtn.classList.add("text-base", "font-medium");
    hideBtn.textContent = "∅";
    hideBtn.setAttribute("aria-label", this.labels.hideFloors);
    FloorControl._markActive(hideBtn, true); // Start with all floors hidden
    hideBtn.addEventListener("click", () => {
      this.setLevel(null);
      // Only collapse on selection in horizontal mode; on larger devices keep it open
      // for quick floor switching.
      if (this.container.classList.contains("horizontal")) {
        this._setClosed(true);
      }
    });
    this.floor_list.appendChild(hideBtn);

    this._recalculateLayout(this.floor_list.children.length);
  }

  setLevel(level: number | null): void {
    // Update button states
    const buttons = this.floor_list.children;
    for (let i = 0; i < buttons.length; i++) {
      const button = buttons[i];
      if (button) {
        // The last button hides all floors; the others map onto `levels` by index.
        const isHideAll = i === buttons.length - 1;
        const active = isHideAll ? level === null : this.levels[i]?.id === level;
        FloorControl._markActive(button, active);
      }
    }

    // Update open/close button text
    const floorLabel =
      level === null ? null : (this.levels.find((l) => l.id === level)?.label ?? null);
    const displayText = floorLabel ?? "∅";
    const vertical = document.getElementById("vertical-oc-text");
    if (vertical) vertical.textContent = displayText;
    const horizontal = document.getElementById("horizontal-oc-text");
    if (horizontal) horizontal.textContent = displayText;
    for (const toggle of this.toggles)
      toggle.setAttribute("aria-label", this.labels.toggle(floorLabel));

    // Update layer visibility
    this._updateLayerVisibility(level);

    // Fire event
    this.fire("level-changed", { level });
  }

  private _updateLayerVisibility(level: number | null): void {
    if (!this.map) return;

    if (level !== null && (INDOOR_TILESET_LEVELS.has(level) || this.availableFloors.has(level))) {
      // Every level is a separate pre-rendered tileset, `indoor_level_<level>`.
      const indoorSource = this.map.getSource("indoor");
      if (indoorSource?.type === "vector") {
        // @ts-expect-error - url property exists on vector tile sources
        const currentUrl = indoorSource.url;
        if (currentUrl) {
          const newUrl = `${currentUrl.slice(0, currentUrl.lastIndexOf("/") + 1)}indoor_level_${level}`;
          // @ts-expect-error - setUrl is available on vector tile sources
          indoorSource.setUrl(newUrl);
        }
      }
    }
  }

  private _recalculateLayout(n: number): void {
    // Calculate required and available size to choose between
    // vertical (default) or horizontal layout
    const mapHeight = this.map?.getContainer()?.clientHeight || 0;
    const topCtrlHeight = document.querySelector(".maplibregl-ctrl-top-left")?.clientHeight || 0;
    const bottomCtrlHeight =
      document.querySelector(".maplibregl-ctrl-bottom-left")?.clientHeight || 0;
    const floorCtrlHeight = document.querySelector(".floor-ctrl")?.clientHeight || 0;

    const availableHeight = mapHeight - topCtrlHeight - bottomCtrlHeight + floorCtrlHeight;
    const requiredHeight = CTRL_BUTTON_PX * n;

    // 3 or fewer buttons can always be displayed in reduced layout.
    // Also, if the control takes only a small amount of space, it is always open.
    if (n <= 3 || requiredHeight < availableHeight * 0.2) {
      this._setClosed(false);
      this.container.classList.remove("horizontal");
      this.container.classList.add("reduced");
    } else {
      this.container.classList.remove("reduced");

      // 25px = 10px reserved for top/bottom margin + 5px between control groups;
      // one extra button height for the open/collapse button.
      if (availableHeight - (requiredHeight + CTRL_BUTTON_PX) > 25) {
        // Enough vertical space: auto-expand on larger devices unless the user has
        // explicitly collapsed the widget via the toggle button.
        this.container.classList.remove("horizontal");
        if (!this._userCollapsed) {
          this._setClosed(false);
        }
      } else {
        // Not enough vertical space: use horizontal (compact) layout, start collapsed.
        this._setClosed(true);
        this.container.classList.add("horizontal");
      }
    }
  }

  // Every change to `.closed` goes through here so the toggles' `aria-expanded` cannot drift from it.
  private _setClosed(closed: boolean): void {
    this.container.classList.toggle("closed", closed);
    for (const toggle of this.toggles) toggle.setAttribute("aria-expanded", String(!closed));
  }

  // `aria-pressed` mirrors `.active`, which is otherwise only a background colour.
  private static _markActive(button: Element, active: boolean): void {
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
}
