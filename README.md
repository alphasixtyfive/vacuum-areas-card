# Vacuum Areas Card

[![Open in HACS](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=alphasixtyfive&repository=vacuum-areas-card&category=plugin)

Choose rooms and start cleaning directly from a Home Assistant dashboard. Show the controls on their own or include a live map with pinch zoom and panning.

The card reads the vacuum's existing [area mapping](https://www.home-assistant.io/integrations/vacuum/#mapping-your-vacuum-areas-to-home-assistant-areas). Room names and icons come from Home Assistant areas. It does not need a second list of room IDs in the dashboard.

## Before you start

- Your vacuum must support Home Assistant's [`vacuum.clean_area`](https://www.home-assistant.io/actions/vacuum.clean_area/) action.
- Map the vacuum's segments to Home Assistant areas in the vacuum entity settings.
- If you want to show a live map, provide an `image` entity for that vacuum.

## Install

Use the HACS button above. If the repository is not listed yet, add `https://github.com/alphasixtyfive/vacuum-areas-card` in **HACS → Custom repositories**, choose **Dashboard**, and install it. Refresh Home Assistant after installation.

For a manual install, copy `vacuum-areas-card.js` to `/config/www/`. Add `/local/vacuum-areas-card.js` as a **JavaScript module** in **Settings → Dashboards → Resources**, then refresh the dashboard.

## Configure

Add the card to a dashboard in YAML mode. Each entry in `vacuums` needs a vacuum `entity`. You can also set a `name` for the tab, a `battery` sensor for the charge percentage and a `map` image for each vacuum.

### Controls only

For quick access to the rooms, leave out `map`. The card fits its height to the controls. Room selection still uses the vacuum's area mapping.

```yaml
type: custom:vacuum-areas-card
vacuums:
  - entity: vacuum.downstairs
```

### Show a map

Add `map` to each vacuum that should display an image. By default, the map appears above the rooms on narrow cards and beside them on wide cards. Existing configurations keep this layout.

```yaml
type: custom:vacuum-areas-card
vacuums:
  - name: Downstairs
    entity: vacuum.downstairs
    map: image.downstairs_map
    battery: sensor.downstairs_battery
  - name: Upstairs
    entity: vacuum.upstairs
    map: image.upstairs_map
    battery: sensor.upstairs_battery
```

### Put the map below the controls

Set `map_position: bottom` alongside `type` to put the controls first at any width. In this example, Downstairs shows its map below the controls and Upstairs shows only the controls. Remove `map_position` or set it to `auto` to restore the default layout.

```yaml
type: custom:vacuum-areas-card
map_position: bottom
vacuums:
  - name: Downstairs
    entity: vacuum.downstairs
    map: image.downstairs_map
  - name: Upstairs
    entity: vacuum.upstairs
```

### Full page view

For a dedicated full-page view, add `full_view: true` beside `type`. The card spans the panel width with square outer corners and a flush map when present. Omit it when placing the card among other cards. Its outer corners then follow the Home Assistant theme, and the map has padding. Room and action buttons follow the theme in either layout.

```yaml
type: custom:vacuum-areas-card
full_view: true
vacuums:
  - entity: vacuum.downstairs
    map: image.downstairs_map
```

### Maintenance

If you already have a sensor that counts vacuum upkeep items, you can add an optional link.

```yaml
maintenance:
  entity: sensor.vacuum_upkeep_items
  navigation_path: /dashboard-home/upkeep
```

The upkeep button appears only when that sensor has a positive numeric value. `navigation_path` must be a local Home Assistant path.

## Using the card

Press **Clean all rooms** for a whole-home clean, or select rooms to change the main button to **Clean N rooms**. The card sends one `vacuum.clean_area` request containing the selected Home Assistant area IDs. Changing vacuums clears the current room selection.

While the vacuum is cleaning, the main button becomes **Pause**. When paused, it becomes **Resume cleaning**. **Stop** cancels the current job without sending the vacuum to the dock. Once the vacuum reports idle, choose different rooms and start a new clean. **Dock** appears when the vacuum can return to base. The details button beside the status opens Home Assistant's native vacuum dialog.

Rooms chosen through this card stay highlighted while that clean is running or paused. The Roborock vacuum entity does not report a job's target-room list, so jobs started elsewhere or viewed after a page reload have no highlighted targets.

If a room lookup or map image fails, use its **Retry** button to try again.

On touch screens, pinch to zoom the map and drag it while zoomed. Double tap resets it. With a keyboard, focus the map and use `+`, `-`, or `0`. Floor tabs support arrow, Home, and End keys.

## Development

The maintained source is in `src/`. Run `npm install` and `npm run build` to generate the root `vacuum-areas-card.js` that HACS downloads. There are no runtime dependencies. `npm test` checks the room/action behavior and that the generated file matches the source. Try layout changes in a Home Assistant dashboard at phone and tablet widths before publishing.

## License

MIT
