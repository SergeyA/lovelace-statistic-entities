# Lovelace Statistic Entities

A Home Assistant Lovelace card that combines the built-in **Entities** and **Statistic** cards. It displays statistic values (`mean`, `min`, `max`, `change`) for one or more entities over configurable periods in an entities-card style list.

## Features

- Entities-card style layout with a title, per-row icons, names, values, and units.
- Supports all statistic card period types: calendar, fixed period, rolling window, and energy date selection.
- Multiple rows can show different statistics and different periods for the same entity.
- Uses Home Assistant number formatting, locale settings, and entity display precision.
- Clicking an entity row opens the entity's more-info dialog.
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

## Configuration

### Card options

| Name | Type | Required | Description |
| --- | --- | --- | --- |
| `type` | string | Yes | `custom:statistic-entities` |
| `title` | string | No | Card title. |
| `icon` | string | No | Icon displayed in the card header. |
| `entities` | list | Yes | List of entity rows (see below). |
| `stat_type` | string | No | Default `stat_type` for rows that do not define their own. |
| `period` | map \| string | No | Default `period` for rows that do not define their own. |
| `energy_date_selection` | boolean | No | Use the energy date selection for rows without a `period`. |
| `collection_key` | string | No | Custom energy collection key (must start with `energy_`). |

### Entity options

| Name | Type | Required | Description |
| --- | --- | --- | --- |
| `entity` | string | Yes | Entity ID with statistics, or an external statistic ID containing `:`. |
| `stat_type` | string | Yes* | Statistic type: `mean`, `min`, `max`, or `change`. |
| `period` | map \| string | Yes* | Period configuration (see below). |
| `name` | string | No | Overrides the entity name. Defaults to the entity name or statistic metadata name. |
| `icon` | string | No | Overrides the entity icon. |
| `unit` | string | No | Overrides the displayed unit of measurement. |
| `energy_date_selection` | boolean | No | Use the energy date selection for this row. |
| `collection_key` | string | No | Per-row energy collection key (must start with `energy_`). |

\* `stat_type` and `period` are required unless defaults are provided at the card level.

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

The card supports [card-mod](https://github.com/thomasloven/lovelace-card-mod) 4.x. The title and rows are plain elements inside the card's open shadow root, so they can be styled with regular selectors (no `$` combinators are needed):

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
      font-size: 22px;
    }
    .row .info {
      padding-inline-start: 12px; /* gap between icon and name */
      padding-inline-end: 6px;    /* gap between name and value */
    }
```

The title uses the same header typography as the standard entities card, so its font size can also be changed via the `--ha-card-header-font-size` CSS variable:

```yaml
card_mod:
  style: |
    :host {
      --ha-card-header-font-size: 22px;
    }
```

## Notes

- Statistics are fetched from Home Assistant's recorder (`recorder/statistic_during_period`) and refreshed every 5 minutes.
- While a value is loading, the card displays `…`. A `null` statistic value is shown as `?`. If a request fails, the row shows `?` with the error message in its tooltip.
- Row clicks open more-info only for regular entities. External statistic IDs (containing `:`) are not clickable.
- The energy date selection period requires an `energy-date-selection` card on the same view, as in the standard statistic card.

## License

[MIT](LICENSE)

