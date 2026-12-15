# Lovelace Statistic Entities

A Home Assistant Lovelace card that combines the built-in **Entities** and **Statistic** cards. It displays statistic values (`mean`, `min`, `max`, `change`) for one or more entities over configurable periods in an entities-card style list.

## Features

- Entities-card style layout with a title, per-row icons, names, values, and units.
- Supports all statistic card period types: calendar, fixed period, rolling window, and energy date selection.
- Multiple rows can show different statistics and different periods for the same entity.
- Can be used instead of the standard Entities card: rows without statistic options are rendered with Home Assistant's native entities row components.
- Uses Home Assistant number formatting, locale settings, and entity display precision.
- Clicking a statistic row opens the entity's more-info dialog.
- No visual editor; configure the card in YAML.

## Installation

### HACS

1. Open HACS in Home Assistant.
2. Open the menu and select **Custom repositories**.
3. Add the URL of this repository and choose **Dashboard** as the repository type.
4. Search for **Lovelace Statistic Entities** and install it.
5. If you manage Lovelace resources in YAML, add the resource manually:

   ```yaml
   resources:
     - url: /hacsfiles/lovelace-statistic-entities/statistic-entities.js
       type: module
   ```

   When dashboard resources are managed in the UI, HACS registers the resource automatically.

### Manual

1. Copy `statistic-entities.js` to `<config>/www/statistic-entities.js`.
2. Add the resource to your Lovelace resources:

   ```yaml
   resources:
     - url: /local/statistic-entities.js
       type: module
   ```

## Example

```yaml
type: custom:statistic-entities
title: Degree days
entities:
  - entity: sensor.udelnyi_raskhod_tepla_na_1_k_s_m2
    stat_type: mean
    name: Daily average
    period:
      rolling_window:
        duration:
          days: 1
  - entity: sensor.udelnyi_raskhod_tepla_na_1_k_s_m2
    stat_type: mean
    name: Monthly average
    period:
      rolling_window:
        duration:
          days: 31
```

## Using as an entities card replacement

Rows without statistic options are rendered by Home Assistant's own entities row components (`loadCardHelpers().createRowElement`), so standard row types, actions, toggles, `secondary_info`, `section`, `divider`, `attribute`, `conditional`, `custom:` rows, and other entities card row features work natively. Statistic rows and regular entities rows can be mixed in any order:

```yaml
type: custom:statistic-entities
title: Boiler room
entities:
  - entity: switch.boiler
  - entity: sensor.room_temperature
    name: Current temperature
  - type: section
    label: Statistics
  - entity: sensor.udelnyi_raskhod_tepla_na_1_k_s_m2
    stat_type: mean
    name: Daily average
    period:
      rolling_window:
        duration:
          days: 1
  - type: divider
```

A row is treated as a statistic row when it has an explicit `stat_type`, `period`, or `energy_date_selection: true`. Otherwise it is passed to the standard Home Assistant row factory.

If card-level `stat_type`, `period`, or `energy_date_selection` defaults are set, entity rows without an explicit `type` remain statistic rows. To use a regular entities row in that case, specify its row type explicitly (for example `type: simple-entity`):

```yaml
type: custom:statistic-entities
stat_type: mean
period:
  calendar:
    period: day
entities:
  - entity: sensor.udelnyi_raskhod_tepla_na_1_k_s_m2
    name: Daily average
  - entity: switch.boiler
    type: simple-entity
    name: Boiler switch
```

Supported entities card options: `title`, `icon`, `color`, `state_color`, all standard row options, and special row types. Not supported yet: `header`, `footer`, `show_header_toggle`, and `theme`.

### Editable text inputs

Rows for `input_text` and `text` entities are rendered as inline editable rows: the entity name is shown in the info column and the input field is placed on the right, using the same row styling and input size variables:

```yaml
type: custom:statistic-entities
entities:
  - entity: input_text.gas_meter_fact
    name: Gas meter reading
```

Changes are sent on change/Enter via `input_text.set_value` or `text.set_value`. Entity attributes `min`, `max`, `pattern`, and `mode: password` are applied, and the field is disabled when the entity is unavailable. The input value is updated from Home Assistant state changes unless the field is focused; a rejected service call reverts the field to the current state.

To keep the native Home Assistant layout with the label inside the input field, specify the row type explicitly:

```yaml
entities:
  - entity: input_text.gas_meter_fact
    type: input-text-entity
  - entity: text.note
    type: text-entity
```

The size of these inputs is controlled by `--statistic-entities-input-width`, `--statistic-entities-input-max-width`, `--statistic-entities-input-height`, and `--statistic-entities-input-font-size`.

## Configuration

### Card options

| Name | Type | Required | Description |
| --- | --- | --- | --- |
| `type` | string | Yes | `custom:statistic-entities` |
| `title` | string | No | Card title. |
| `icon` | string | No | Icon displayed in the card header. |
| `entities` | list | Yes | List of rows (see below). |
| `stat_type` | string | No | Default `stat_type` for statistic rows that do not define their own. |
| `period` | map \| string | No | Default `period` for statistic rows that do not define their own. |
| `energy_date_selection` | boolean | No | Use the energy date selection for statistic rows without a `period`. |
| `collection_key` | string | No | Custom energy collection key (must start with `energy_`). |
| `color` | string | No | Icon color for standard entity rows. Defaults to `state` as in the entities card. |
| `state_color` | boolean | No | Legacy alias that maps to `color: state` or `color: none` for standard rows. |

### Entity options

| Name | Type | Required | Description |
| --- | --- | --- | --- |
| `entity` | string | Yes* | Entity ID with statistics, or an external statistic ID containing `:`. |
| `stat_type` | string | Yes** | Statistic type: `mean`, `min`, `max`, or `change`. |
| `period` | map \| string | Yes** | Period configuration (see below). |
| `name` | string | No | Overrides the entity name. Defaults to the entity name or statistic metadata name. |
| `icon` | string | No | Overrides the entity icon. |
| `unit` | string | No | Overrides the displayed unit of measurement. |
| `energy_date_selection` | boolean | No | Use the energy date selection for this row. |
| `collection_key` | string | No | Per-row energy collection key (must start with `energy_`). |
| `type` | string | No | Standard entities row type (for example `simple-entity`). Forces a regular entities row. |

\* Required for entity rows; rows with an explicit `type` (such as `section` or `divider`) may omit `entity`.<br>
\*\* Required for statistic rows unless defaults are provided at the card level.

### Period options

#### Calendar

Calculates a statistic for a calendar period, optionally shifted by an offset.

| Name | Type | Required | Description |
| --- | --- | --- | --- |
| `calendar.period` | string | Yes | One of `hour`, `day`, `week`, `month`, `year`. |
| `calendar.offset` | integer | No | Offset from the current period (`0` is the current period, `-1` the previous one). |
| `calendar.first_weekday` | string | No | First day of the week for `week` periods (for example `mon`). Defaults to the Home Assistant locale setting. |

```yaml
period:
  calendar:
    period: month
    offset: -1
```

#### Fixed period

Calculates a statistic for a fixed time range. Both `start` and `end` are optional; omit them for all available history.

| Name | Type | Required | Description |
| --- | --- | --- | --- |
| `fixed_period.start` | string | No | Start date or datetime. |
| `fixed_period.end` | string | No | End date or datetime. |

```yaml
period:
  fixed_period:
    start: "2022-01-01"
    end: "2022-12-31"
```

`start_time` and `end_time` are also accepted as aliases for `start` and `end`. Date-only values are treated as UTC midnight.

#### Rolling window

Calculates a statistic for a rolling window ending at the current time.

| Name | Type | Required | Description |
| --- | --- | --- | --- |
| `rolling_window.duration` | map | Yes | Window length with `days`, `hours`, `minutes`, `seconds`, and/or `milliseconds`. |
| `rolling_window.offset` | map | No | Offset applied to the window using the same keys as `duration`. |

```yaml
period:
  rolling_window:
    duration:
      days: 1
```

#### Energy date selection

Links the row to an **Energy date selection** card placed on the same view.

```yaml
period: energy_date_selection
```

or, as a card-level setting:

```yaml
type: custom:statistic-entities
energy_date_selection: true
entities:
  - entity: sensor.energy_consumption
    stat_type: change
    name: Selected period
```

## Styling with card-mod

The card supports [card-mod](https://github.com/thomasloven/lovelace-card-mod) 4.x. The header and list container are single elements inside the card's open shadow root and can be styled with regular selectors (no `$` combinators):

- `.card-header .title` — card title;
- `.states` — rows container (`gap` and `padding-bottom`).

To style **all rows** uniformly (both statistic rows and standard entities rows), use the following CSS custom properties:

| Variable | Default | Description |
| --- | --- | --- |
| `--statistic-entities-row-info-padding-start` | `16px` | Gap between icon and row name. |
| `--statistic-entities-row-info-padding-end` | `8px` | Gap between row name and value. |
| `--statistic-entities-row-icon-container-size` | `40px` | Icon container size (`state-badge`) and row height. |
| `--statistic-entities-row-icon-size` | `24px` | Icon size (`--mdc-icon-size`). |
| `--statistic-entities-row-font-size` | `inherit` | Row text font size. |
| `--statistic-entities-input-width` | `auto` | Fixed width of input fields in native rows (`number`, `input_number`, `input_text`). Overrides any existing width. |
| `--statistic-entities-input-max-width` | `none` | Maximum width cap for input fields. Does not change fields that are already narrower. |
| `--statistic-entities-input-height` | `56px` | Height of the `ha-input` field in native rows. |
| `--statistic-entities-input-font-size` | `inherit` | Font size of input fields. |
| `--statistic-entities-input-padding-top` | `var(--ha-space-3)` | Top padding of the inner input element. |
| `--statistic-entities-slider-max-width` | `200px` | Maximum width of sliders in `number`/`input_number` rows. |

The card applies these variables in its own statistic rows and automatically injects small stylesheets into native row shadow roots (both `hui-generic-entity-row` internals and row-level controls such as `ha-input` and `ha-slider`). Because CSS custom properties inherit through shadow DOM, setting the variables on `:host` is enough to style every row:

```yaml
type: custom:statistic-entities
title: Degree days
entities:
  - entity: sensor.udelnyi_raskhod_tepla_na_1_k_s_m2
    stat_type: mean
    name: Daily average
    period:
      rolling_window:
        duration:
          days: 1
card_mod:
  style: |
    .card-header .title {
      font-size: 17px;
      line-height: 17px;
    }
    .states {
      gap: 2px;
      padding-bottom: 8px;
    }
    :host {
      --statistic-entities-row-info-padding-start: 4px;
      --statistic-entities-row-info-padding-end: 4px;
      --statistic-entities-row-icon-container-size: 32px;
      --statistic-entities-row-icon-size: 18px;
      --statistic-entities-input-max-width: 160px;
      --statistic-entities-input-height: 40px;
      --statistic-entities-slider-max-width: 120px;
    }
```

The title also honors the standard `--ha-card-header-font-size` variable:

```yaml
card_mod:
  style: |
    :host {
      --ha-card-header-font-size: 22px;
    }
```

The row variables cover native rows based on `hui-generic-entity-row` (simple, sensor, toggle, button, number, select, text, time, and similar rows). Complex rows with custom layouts (for example `climate` or `media_player`) may require card-mod `$` selectors. The stylesheet is injected asynchronously after a native row renders, with retries for lazily loaded rows.

## Notes

- Statistics are fetched from Home Assistant's recorder (`recorder/statistic_during_period`) and refreshed every 5 minutes.
- While a value is loading, the card displays `…`. A `null` statistic value is shown as `?`. If a request fails, the row shows `?` with the error message in its tooltip.
- Row clicks open more-info only for regular entities. External statistic IDs (containing `:`) are not clickable.
- The energy date selection period requires an `energy-date-selection` card on the same view, as in the standard statistic card.

## License

[MIT](LICENSE)

