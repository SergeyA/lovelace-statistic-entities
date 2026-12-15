/**
 * Statistic Entities card for Home Assistant.
 *
 * An entities-card style card that displays statistic values (mean, min,
 * max, change) for one or more entities over configurable periods.
 * Configuration is YAML-only; no visual editor is provided.
 */

const CARD_TYPE = "statistic-entities";
const STAT_TYPES = ["mean", "min", "max", "change"];
const CALENDAR_PERIODS = ["hour", "day", "week", "month", "year"];
const PERIOD_KINDS = ["calendar", "fixed_period", "rolling_window"];
const DURATION_KEYS = ["days", "hours", "minutes", "seconds", "milliseconds"];
const WEEKDAYS_SHORT = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const WEEKDAYS_LONG = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];
const ENERGY_DATE_SELECTION = "energy_date_selection";
const ENERGY_COLLECTION_KEY_PREFIX = "energy_";
const VALID_ENTITY_ID = /^(\w+)\.(\w+)$/;

const STATISTIC_VALUE_COMMAND = "recorder/statistic_during_period";
const STATISTIC_METADATA_COMMAND = "recorder/get_statistics_metadata";

const REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const ENERGY_RETRY_INTERVAL_MS = 500;

const LOADING_TEXT = "…";
const NULL_VALUE_TEXT = "?";

const DEFAULT_ROW_ICON = "mdi:chart-box-outline";
const DEVICE_CLASS_ICONS = {
  temperature: "mdi:thermometer",
  humidity: "mdi:water-percent",
  power: "mdi:flash",
  energy: "mdi:lightning-bolt",
  gas: "mdi:fire",
  water: "mdi:water",
  battery: "mdi:battery",
  voltage: "mdi:sine-wave",
  current: "mdi:current-ac",
  frequency: "mdi:sine-wave",
  pressure: "mdi:gauge",
  illuminance: "mdi:brightness-5",
  carbon_dioxide: "mdi:molecule-co2",
  pm25: "mdi:blur",
  monetary: "mdi:cash",
  duration: "mdi:timer-outline",
  data_rate: "mdi:speedometer",
  signal_strength: "mdi:signal",
  volume: "mdi:cube-outline",
  weight: "mdi:scale",
  distance: "mdi:map-marker-distance",
  speed: "mdi:speedometer",
  aqi: "mdi:air-filter",
};

const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const isValidEntityId = (entityId) =>
  typeof entityId === "string" && VALID_ENTITY_ID.test(entityId);

const INPUT_ROW_DOMAINS = new Set(["input_text", "text"]);

const isExternalStatistic = (statisticId) =>
  typeof statisticId === "string" && statisticId.includes(":");

const getEntityDomain = (entityId) =>
  typeof entityId === "string" ? entityId.split(".", 1)[0] : "";

const assertKnownKeys = (object, allowedKeys, label) => {
  for (const key of Object.keys(object)) {
    if (!allowedKeys.includes(key)) {
      throw new Error(`${label} has unsupported key "${key}"`);
    }
  }
};

const validateCollectionKey = (key) => {
  if (
    typeof key !== "string" ||
    !key.startsWith(ENERGY_COLLECTION_KEY_PREFIX)
  ) {
    throw new Error(
      `collection_key must be a string starting with "${ENERGY_COLLECTION_KEY_PREFIX}"`
    );
  }
};

const toValidDate = (value) => {
  if (value === undefined || value === null) {
    return undefined;
  }
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
};

/**
 * Returns the short weekday used by the recorder API for the start of week.
 * Mirrors the frontend firstWeekday() helper used by the statistic card.
 */
const firstWeekdayShort = (locale) => {
  const configured = locale?.first_weekday;
  if (typeof configured === "string" && configured !== "language") {
    const longIndex = WEEKDAYS_LONG.indexOf(configured);
    if (longIndex !== -1) {
      return WEEKDAYS_SHORT[longIndex];
    }
    const shortIndex = WEEKDAYS_SHORT.indexOf(configured);
    if (shortIndex !== -1) {
      return WEEKDAYS_SHORT[shortIndex];
    }
  }

  const language = locale?.language;
  if (
    language &&
    typeof Intl !== "undefined" &&
    typeof Intl.Locale === "function"
  ) {
    try {
      const localeInfo = new Intl.Locale(language);
      const weekInfo =
        localeInfo.weekInfo ||
        (typeof localeInfo.getWeekInfo === "function"
          ? localeInfo.getWeekInfo()
          : undefined);
      if (weekInfo && typeof weekInfo.firstDay === "number") {
        return WEEKDAYS_SHORT[weekInfo.firstDay % 7];
      }
    } catch (_err) {
      // Fall through to the default below.
    }
  }

  return "mon";
};

/**
 * Normalizes a date value from YAML or JSON to an ISO datetime string.
 * Date-only strings are treated as UTC midnight, matching YAML timestamp
 * parsing in the Home Assistant frontend.
 */
const normalizeDateValue = (value) => {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) {
      return undefined;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const date = new Date(`${trimmed}T00:00:00.000Z`);
      return Number.isNaN(date.getTime()) ? trimmed : date.toISOString();
    }
    return trimmed;
  }
  return undefined;
};

const normalizeDuration = (value, label) => {
  if (!isPlainObject(value)) {
    throw new Error(`${label} must be an object`);
  }
  assertKnownKeys(value, DURATION_KEYS, label);

  const duration = {};
  for (const key of DURATION_KEYS) {
    if (value[key] === undefined) {
      continue;
    }
    const amount = value[key];
    if (typeof amount !== "number" || !Number.isFinite(amount)) {
      throw new Error(`${label}.${key} must be a number`);
    }
    duration[key] = amount;
  }
  if (Object.keys(duration).length === 0) {
    throw new Error(
      `${label} must contain at least one of: ${DURATION_KEYS.join(", ")}`
    );
  }
  return duration;
};
/**
 * Validates and normalizes a period configuration.
 * Returns { energy: true } for the legacy "energy_date_selection" period,
 * otherwise { calendar } / { fixed_period } / { rolling_window }.
 */
const normalizePeriod = (period, label) => {
  if (period === ENERGY_DATE_SELECTION) {
    return { energy: true };
  }
  if (!isPlainObject(period)) {
    throw new Error(
      `${label}: period must be an object with calendar, fixed_period or rolling_window, or "${ENERGY_DATE_SELECTION}"`
    );
  }
  assertKnownKeys(period, PERIOD_KINDS, `${label}: period`);

  const kinds = PERIOD_KINDS.filter((kind) => period[kind] !== undefined);
  if (kinds.length !== 1) {
    throw new Error(
      `${label}: period must contain exactly one of: ${PERIOD_KINDS.join(", ")}`
    );
  }

  const kind = kinds[0];
  const value = period[kind];
  if (!isPlainObject(value)) {
    throw new Error(`${label}: period.${kind} must be an object`);
  }

  if (kind === "calendar") {
    assertKnownKeys(
      value,
      ["period", "offset", "first_weekday"],
      `${label}: period.calendar`
    );
    if (!CALENDAR_PERIODS.includes(value.period)) {
      throw new Error(
        `${label}: period.calendar.period must be one of: ${CALENDAR_PERIODS.join(", ")}`
      );
    }
    const calendar = { period: value.period };
    if (value.offset !== undefined) {
      if (typeof value.offset !== "number" || !Number.isInteger(value.offset)) {
        throw new Error(`${label}: period.calendar.offset must be an integer`);
      }
      calendar.offset = value.offset;
    }
    if (value.first_weekday !== undefined) {
      if (typeof value.first_weekday !== "string") {
        throw new Error(
          `${label}: period.calendar.first_weekday must be a weekday name`
        );
      }
      const longIndex = WEEKDAYS_LONG.indexOf(value.first_weekday);
      const shortIndex = WEEKDAYS_SHORT.indexOf(value.first_weekday);
      if (longIndex === -1 && shortIndex === -1) {
        throw new Error(
          `${label}: period.calendar.first_weekday must be one of: ${WEEKDAYS_LONG.join(", ")}`
        );
      }
      calendar.first_weekday =
        longIndex !== -1 ? WEEKDAYS_SHORT[longIndex] : WEEKDAYS_SHORT[shortIndex];
    }
    return { calendar };
  }

  if (kind === "fixed_period") {
    assertKnownKeys(
      value,
      ["start", "end", "start_time", "end_time"],
      `${label}: period.fixed_period`
    );
    const startValue =
      value.start_time !== undefined ? value.start_time : value.start;
    const endValue = value.end_time !== undefined ? value.end_time : value.end;

    const fixedPeriod = {};
    if (startValue !== undefined) {
      const start = normalizeDateValue(startValue);
      if (start === undefined) {
        throw new Error(
          `${label}: period.fixed_period.start must be a date or datetime`
        );
      }
      fixedPeriod.start_time = start;
    }
    if (endValue !== undefined) {
      const end = normalizeDateValue(endValue);
      if (end === undefined) {
        throw new Error(
          `${label}: period.fixed_period.end must be a date or datetime`
        );
      }
      fixedPeriod.end_time = end;
    }
    return { fixed_period: fixedPeriod };
  }

  // rolling_window
  assertKnownKeys(
    value,
    ["duration", "offset"],
    `${label}: period.rolling_window`
  );
  const rollingWindow = {
    duration: normalizeDuration(
      value.duration,
      `${label}: period.rolling_window.duration`
    ),
  };
  if (value.offset !== undefined) {
    rollingWindow.offset = normalizeDuration(
      value.offset,
      `${label}: period.rolling_window.offset`
    );
  }
  return { rolling_window: rollingWindow };
};

const isCustomType = (type) =>
  typeof type === "string" && type.startsWith("custom:");

const migrateRowStateColor = (rowConfig) => {
  if (rowConfig.state_color === undefined) {
    return rowConfig;
  }
  const { state_color, ...rest } = rowConfig;
  return {
    color: state_color ? "state" : "none",
    ...rest,
  };
};

/**
 * Validates the card configuration and returns normalized row definitions.
 * Rows with statistic options become statistic rows; all other rows are
 * passed to the standard Home Assistant entities row factory.
 */
const parseCardConfig = (config) => {
  if (!isPlainObject(config)) {
    throw new Error("Invalid configuration");
  }
  if (!Array.isArray(config.entities)) {
    throw new Error('"entities" must be a list');
  }
  if (config.collection_key !== undefined) {
    validateCollectionKey(config.collection_key);
  }

  const defaultStatType = config.stat_type;
  if (defaultStatType !== undefined && !STAT_TYPES.includes(defaultStatType)) {
    throw new Error(`stat_type must be one of: ${STAT_TYPES.join(", ")}`);
  }

  const cardEnergySelection =
    config.energy_date_selection === true ||
    config.period === ENERGY_DATE_SELECTION;

  let defaultPeriod;
  if (config.period !== undefined && config.period !== ENERGY_DATE_SELECTION) {
    const normalized = normalizePeriod(config.period, "Card");
    if (!normalized.energy) {
      defaultPeriod = normalized;
    }
  }

  const hasStatDefaults =
    defaultStatType !== undefined ||
    defaultPeriod !== undefined ||
    cardEnergySelection;

  let cardColor = config.color;
  if (cardColor === undefined) {
    cardColor = config.state_color === false ? "none" : "state";
  }

  const rows = config.entities.map((rawEntity, index) => {
    const label = `Entity ${index + 1}`;
    const isString = typeof rawEntity === "string";
    if (!isString && !isPlainObject(rawEntity)) {
      throw new Error(`${label}: must be an object or an entity id`);
    }
    const item = isString ? { entity: rawEntity } : rawEntity;

    const hasExplicitStatOptions =
      item.stat_type !== undefined ||
      item.period !== undefined ||
      item.energy_date_selection === true;
    const isTypedRow = item.type !== undefined;
    const isInputRow =
      !hasExplicitStatOptions &&
      !isTypedRow &&
      typeof item.entity === "string" &&
      INPUT_ROW_DOMAINS.has(getEntityDomain(item.entity));

    if (isInputRow) {
      if (!isValidEntityId(item.entity)) {
        throw new Error(`${label}: invalid entity "${item.entity}"`);
      }
      return {
        kind: "input",
        index,
        entity: item.entity,
        name: item.name,
        icon: item.icon,
      };
    }

    const isStatRow =
      hasExplicitStatOptions ||
      (hasStatDefaults && !isTypedRow && item.entity !== undefined);

    if (!isStatRow) {
      let standardConfig = isString ? { entity: rawEntity } : { ...rawEntity };
      if (!isCustomType(standardConfig.type)) {
        standardConfig = migrateRowStateColor(standardConfig);
      }
      if (standardConfig.type === undefined) {
        if (
          typeof standardConfig.entity !== "string" ||
          standardConfig.entity === ""
        ) {
          throw new Error(`${label}: "entity" is required`);
        }
        if (!isValidEntityId(standardConfig.entity)) {
          throw new Error(
            `${label}: invalid entity "${standardConfig.entity}"`
          );
        }
      }
      if (
        cardColor !== undefined &&
        standardConfig.color === undefined &&
        !isCustomType(standardConfig.type)
      ) {
        standardConfig.color = cardColor;
      }
      return {
        kind: "standard",
        index,
        config: standardConfig,
      };
    }

    if (typeof item.entity !== "string" || item.entity === "") {
      throw new Error(`${label}: "entity" is required`);
    }
    if (!isExternalStatistic(item.entity) && !isValidEntityId(item.entity)) {
      throw new Error(`${label}: invalid entity "${item.entity}"`);
    }

    if (item.collection_key !== undefined) {
      validateCollectionKey(item.collection_key);
    }
    const collectionKey = item.collection_key ?? config.collection_key;

    const statType = item.stat_type ?? defaultStatType;
    if (!STAT_TYPES.includes(statType)) {
      throw new Error(
        `${label}: stat_type must be one of: ${STAT_TYPES.join(", ")}`
      );
    }

    let energy = false;
    let period;
    if (item.energy_date_selection === true) {
      energy = true;
    } else if (item.period !== undefined) {
      const normalized = normalizePeriod(item.period, label);
      if (normalized.energy) {
        energy = true;
      } else {
        period = normalized;
      }
    } else if (cardEnergySelection) {
      energy = true;
    } else if (defaultPeriod) {
      period = defaultPeriod;
    } else {
      throw new Error(`${label}: "period" is required`);
    }

    return {
      kind: "stat",
      index,
      entity: item.entity,
      statType,
      energy,
      period,
      collectionKey,
      name: item.name,
      icon: item.icon,
      unit: item.unit,
    };
  });

  return rows;
};

const getNumberLocale = (locale) => {
  switch (locale?.number_format) {
    case "comma_decimal":
      return ["en-US", "en"];
    case "decimal_comma":
      return ["de", "es", "it"];
    case "space_comma":
      return ["fr", "sv", "cs"];
    case "quote_decimal":
      return ["de-CH"];
    case "system":
      return undefined;
    default:
      return locale?.language;
  }
};

const formatStatisticNumber = (value, hass, entityId) => {
  const locale = hass?.locale;
  const precision = hass?.entities?.[entityId]?.display_precision;
  const options =
    precision != null
      ? { minimumFractionDigits: precision, maximumFractionDigits: precision }
      : { maximumFractionDigits: 2 };

  try {
    if (locale?.number_format === "none") {
      return new Intl.NumberFormat("en-US", {
        ...options,
        useGrouping: false,
      }).format(value);
    }
    return new Intl.NumberFormat(getNumberLocale(locale), options).format(value);
  } catch (_err) {
    return String(value);
  }
};

const CARD_STYLES = `
  :host {
    display: block;
  }

  ha-card {
    height: 100%;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }

  .card-header {
    display: flex;
    justify-content: space-between;
  }

  .card-header[hidden] {
    display: none;
  }

  .title {
    margin: 0;
    font: inherit;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  #header-icon {
    padding: 0px 18px 0px 8px;
  }

  #header-icon[hidden] {
    display: none;
  }

  .states {
    flex: 1;
    min-height: 0;
    overflow-x: hidden;
    display: flex;
    flex-direction: column;
    gap: var(--entities-card-row-gap, var(--card-row-gap, 8px));
  }

  .row {
    position: relative;
    display: flex;
    align-items: center;
    flex-direction: row;
    width: 100%;
    font-size: var(--statistic-entities-row-font-size, inherit);
    outline: none;
    transition: background-color 180ms ease-in-out;
  }

  .row.interactive {
    cursor: pointer;
  }

  .row.interactive:focus-visible {
    background-color: var(--primary-background-color);
  }

  .standard-row {
    position: relative;
  }

  .standard-row > * {
    overflow: clip visible;
  }

  .states:first-child > div:first-child > hui-section-row::part(divider) {
    display: none;
  }

  .states:first-child > div:first-child > hui-section-row::part(label) {
    margin-top: 0;
  }

  .standard-row-fallback {
    padding: 8px 16px;
    color: var(--error-color, #db4437);
  }

  .icon-wrap {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 var(--statistic-entities-row-icon-container-size, 40px);
    width: var(--statistic-entities-row-icon-container-size, 40px);
    height: var(--statistic-entities-row-icon-container-size, 40px);
    box-sizing: border-box;
    border-radius: var(--state-badge-border-radius, 50%);
    color: var(--state-icon-color, #44739e);
  }

  .entity-icon {
    --mdc-icon-size: var(--statistic-entities-row-icon-size, 24px);
  }

  .info {
    flex: 1 1 30%;
    min-width: 0;
    padding-inline-start: var(--statistic-entities-row-info-padding-start, 16px);
    padding-inline-end: var(--statistic-entities-row-info-padding-end, 8px);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .name {
    display: block;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .state {
    flex: 0 1 auto;
    min-width: 0;
    text-align: var(--float-end, right);
    direction: ltr;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .input-row .input-container {
    flex: 0 1 auto;
    display: flex;
    justify-content: flex-end;
    min-width: 0;
    max-width: var(--statistic-entities-input-max-width, 60%);
  }

  .input-row .input-container input {
    width: var(--statistic-entities-input-width, 180px);
    max-width: 100%;
    height: var(--statistic-entities-input-height, 56px);
    padding: 0 var(--ha-space-4, 16px);
    box-sizing: border-box;
    font-family: inherit;
    font-size: var(--statistic-entities-input-font-size, inherit);
    color: var(--primary-text-color);
    background-color: transparent;
    border: none;
    border-bottom: 1px solid
      var(--ha-color-border-neutral-loud, var(--divider-color));
    border-radius: 0;
    outline: none;
    transition:
      border-color 150ms ease-in-out,
      background-color 150ms ease-in-out;
  }

  .input-row .input-container input:hover:not(:disabled) {
    background-color: var(--ha-color-form-background-hover, transparent);
  }

  .input-row .input-container input:focus,
  .input-row .input-container input:focus-visible {
    border-bottom: 2px solid var(--primary-color);
  }

  .input-row .input-container input:disabled {
    background-color: var(--ha-color-form-background-disabled, transparent);
    opacity: 0.5;
  }

  .state.error {
    color: var(--error-color, #db4437);
  }

  .state.loading {
    color: var(--secondary-text-color);
  }
`;

/**
 * Styles injected into native hui-generic-entity-row shadow roots so the
 * same card-level CSS variables apply to both statistic and standard rows.
 */
const NATIVE_ROW_STYLE = `
  .row .info {
    padding-left: var(--statistic-entities-row-info-padding-start, 16px);
    padding-right: var(--statistic-entities-row-info-padding-end, 8px);
    padding-inline-start: var(--statistic-entities-row-info-padding-start, 16px);
    padding-inline-end: var(--statistic-entities-row-info-padding-end, 8px);
  }

  .row state-badge {
    width: var(--statistic-entities-row-icon-container-size, 40px);
    height: var(--statistic-entities-row-icon-container-size, 40px);
    flex: 0 0 var(--statistic-entities-row-icon-container-size, 40px);
    --mdc-icon-size: var(--statistic-entities-row-icon-size, 24px);
  }

  .row {
    font-size: var(--statistic-entities-row-font-size, inherit);
  }
`;

/**
 * Styles injected into native entity row shadow roots to control input
 * fields and sliders (number, input_number, input_text, etc.).
 */
const NATIVE_INPUT_STYLE = `
  .flex.box {
    flex-grow: 0;
    width: var(--statistic-entities-input-width, auto);
    max-width: var(--statistic-entities-input-max-width, none);
  }

  .flex.box ha-input {
    width: 100%;
    max-width: var(
      --statistic-entities-input-max-width,
      var(--statistic-entities-input-width, none)
    );
  }

  hui-generic-entity-row > ha-input {
    width: var(--statistic-entities-input-width, 100%);
    max-width: var(
      --statistic-entities-input-max-width,
      var(--statistic-entities-input-width, none)
    );
    margin-inline-start: auto;
  }

  .flex ha-slider {
    max-width: var(--statistic-entities-slider-max-width, 200px);
  }

  ha-input {
    font-size: var(--statistic-entities-input-font-size, inherit);
  }

  ha-input::part(wa-base) {
    height: var(--statistic-entities-input-height, 56px);
  }

  ha-input::part(wa-input) {
    padding-top: var(
      --statistic-entities-input-padding-top,
      var(--ha-space-3)
    );
  }
`;

const NATIVE_ROW_STYLE_RETRY_MS = 100;
const NATIVE_ROW_STYLE_MAX_ATTEMPTS = 10;

class StatisticEntitiesCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });

    this._hass = undefined;
    this._config = undefined;
    this._rows = [];
    this._rowViews = [];
    this._inputRowViews = [];
    this._standardRowViews = [];
    this._styleEl = undefined;
    this._cardEl = undefined;
    this._statesEl = undefined;
    this._headerEl = undefined;
    this._headerIconEl = undefined;
    this._titleEl = undefined;

    this._connected = false;
    this._interval = undefined;
    this._updateScheduled = false;
    this._fetchStarted = false;
    this._refreshId = 0;

    this._statsByRequest = new Map();
    this._metadata = new Map();
    this._metadataKey = undefined;
    this._metadataLoaded = false;
    this._metadataLoading = false;
    this._metadataRequestId = 0;

    this._energySubs = new Map();
    this._energyPeriods = new Map();
    this._energyRetryTimer = undefined;

    this._localeKey = undefined;
    this._helpersPromise = undefined;
    this._renderToken = 0;

    this._handleRowClick = this._handleRowClick.bind(this);
    this._handleRowKeydown = this._handleRowKeydown.bind(this);
    this._handleRowVisibilityChanged =
      this._handleRowVisibilityChanged.bind(this);
  }

  setConfig(config) {
    const rows = parseCardConfig(config);
    // Keep the full original config so integrations like card-mod can read
    // card_mod and type directly from the card element.
    this._config = config;
    this._rows = rows;

    this._refreshId += 1;
    this._metadataRequestId += 1;
    this._fetchStarted = false;
    this._statsByRequest = new Map();
    this._metadata = new Map();
    this._metadataKey = undefined;
    this._metadataLoaded = false;
    this._metadataLoading = false;
    this._cleanupEnergySubscriptions();

    this._renderCard();
    this._updateView();
    this._start();
  }

  set hass(hass) {
    const previousConnection = this._hass?.connection;
    const previousLocaleKey = this._localeKey;
    this._hass = hass;
    this._forwardHassToStandardRows(hass);

    if (!this._config) {
      return;
    }

    if (previousConnection !== hass?.connection) {
      this._refreshId += 1;
      this._metadataRequestId += 1;
      this._fetchStarted = false;
      this._statsByRequest = new Map();
      this._metadata = new Map();
      this._metadataKey = undefined;
      this._metadataLoaded = false;
      this._metadataLoading = false;
      this._cleanupEnergySubscriptions();
    }

    if (this._connected) {
      if (!this._fetchStarted) {
        this._start();
      } else if (this._hasEnergyRows()) {
        this._ensureEnergySubscriptions();
      }
    }

    const localeKey = `${hass?.locale?.language ?? ""}|${
      hass?.locale?.first_weekday ?? ""
    }`;
    this._localeKey = localeKey;
    if (
      this._connected &&
      previousLocaleKey !== undefined &&
      previousLocaleKey !== localeKey
    ) {
      this._refreshStatistics();
    }

    this._scheduleUpdate();
  }

  connectedCallback() {
    this._connected = true;
    this.addEventListener(
      "row-visibility-changed",
      this._handleRowVisibilityChanged
    );
    this._start();
    for (const view of this._standardRowViews) {
      if (view.element && !view.nativeStyled && view.styleTimer === undefined) {
        this._styleNativeRow(view, this._renderToken).catch(() => {});
      }
    }
  }

  disconnectedCallback() {
    this._connected = false;
    this.removeEventListener(
      "row-visibility-changed",
      this._handleRowVisibilityChanged
    );
    this._cleanupStandardRowStyleTimers();
    this._refreshId += 1;
    this._metadataRequestId += 1;
    this._fetchStarted = false;
    if (this._interval !== undefined) {
      clearInterval(this._interval);
      this._interval = undefined;
    }
    this._cleanupEnergySubscriptions();
  }

  getCardSize() {
    const headerSize =
      this._config && (this._config.title || this._config.icon) ? 2 : 0;
    return headerSize + Math.max(this._rows.length, 1);
  }

  getGridOptions() {
    return {
      columns: 12,
      rows: "auto",
      min_columns: 3,
    };
  }

  _start() {
    if (!this._connected || !this._config || !this._hass) {
      return;
    }
    if (this._hasEnergyRows()) {
      this._ensureEnergySubscriptions();
    }
    if (!this._metadataLoaded && !this._metadataLoading) {
      this._fetchMetadata();
    }
    if (!this._fetchStarted) {
      this._fetchStarted = true;
      this._refreshStatistics();
    }
    if (this._interval === undefined) {
      this._interval = setInterval(
        () => this._onRefreshTimer(),
        REFRESH_INTERVAL_MS
      );
    }
  }

  _onRefreshTimer() {
    if (!this._connected || !this._config || !this._hass) {
      return;
    }
    if (this._hasEnergyRows()) {
      this._ensureEnergySubscriptions();
    }
    if (!this._metadataLoaded && !this._metadataLoading) {
      this._fetchMetadata();
    }
    this._refreshStatistics();
  }

  _renderCard() {
    const root = this.shadowRoot;
    if (!root) {
      return;
    }

    this._renderToken += 1;
    const renderToken = this._renderToken;

    if (!this._styleEl || !root.contains(this._styleEl)) {
      const styleEl = document.createElement("style");
      styleEl.id = "statistic-entities-style";
      styleEl.textContent = CARD_STYLES;
      root.prepend(styleEl);
      this._styleEl = styleEl;
    } else if (this._styleEl.textContent !== CARD_STYLES) {
      this._styleEl.textContent = CARD_STYLES;
    }

    if (!this._cardEl || !root.contains(this._cardEl)) {
      const cardEl = document.createElement("ha-card");

      const headerEl = document.createElement("div");
      headerEl.className = "card-header";
      headerEl.id = "header";
      headerEl.hidden = true;

      const titleEl = document.createElement("h1");
      titleEl.className = "title";

      const headerIconEl = document.createElement("ha-icon");
      headerIconEl.id = "header-icon";
      headerIconEl.hidden = true;

      const titleTextEl = document.createElement("span");
      titleTextEl.id = "title-text";

      titleEl.append(headerIconEl, document.createTextNode(" "), titleTextEl);
      headerEl.appendChild(titleEl);

      const statesEl = document.createElement("div");
      statesEl.className = "states card-content";
      statesEl.id = "states";
      statesEl.setAttribute("role", "list");
      statesEl.addEventListener("click", this._handleRowClick);
      statesEl.addEventListener("keydown", this._handleRowKeydown);

      cardEl.append(headerEl, statesEl);
      root.appendChild(cardEl);

      this._cardEl = cardEl;
      this._headerEl = headerEl;
      this._headerIconEl = headerIconEl;
      this._titleEl = titleTextEl;
      this._statesEl = statesEl;
    }

    // Remove only row elements created by this card; foreign nodes added to
    // the shadow root (for example by card-mod) must be preserved.
    for (const view of this._rowViews) {
      if (view.element.parentNode === this._statesEl) {
        this._statesEl.removeChild(view.element);
      }
    }
    this._rowViews = [];
    for (const view of this._inputRowViews) {
      if (view.element.parentNode === this._statesEl) {
        this._statesEl.removeChild(view.element);
      }
    }
    this._inputRowViews = [];
    this._cleanupStandardRowStyleTimers();
    for (const view of this._standardRowViews) {
      if (view.wrapper.parentNode === this._statesEl) {
        this._statesEl.removeChild(view.wrapper);
      }
    }
    this._standardRowViews = [];

    if (!this._statesEl) {
      return;
    }
    for (const row of this._rows) {
      if (row.kind === "standard") {
        const wrapper = document.createElement("div");
        wrapper.className = "standard-row";
        wrapper.dataset.index = String(row.index);
        const view = {
          row,
          wrapper,
          element: undefined,
          attempted: false,
        };
        this._standardRowViews.push(view);
        this._statesEl.appendChild(wrapper);
      } else if (row.kind === "input") {
        const inputView = this._createInputRowView(row);
        this._inputRowViews.push(inputView);
        this._statesEl.appendChild(inputView.element);
      } else {
        const rowView = this._createRowView(row);
        this._rowViews.push(rowView);
        this._statesEl.appendChild(rowView.element);
      }
    }
    if (this._standardRowViews.length > 0) {
      this._hydrateStandardRows(renderToken);
    }
  }

  _forwardHassToStandardRows(hass) {
    for (const view of this._standardRowViews) {
      if (view.element) {
        view.element.hass = hass;
      }
    }
  }

  _getCardHelpers() {
    if (!this._helpersPromise) {
      if (
        typeof window !== "undefined" &&
        typeof window.loadCardHelpers === "function"
      ) {
        this._helpersPromise = Promise.resolve()
          .then(() => window.loadCardHelpers())
          .catch((err) => {
            console.warn(
              "[statistic-entities] Failed to load Home Assistant card helpers",
              err
            );
            return undefined;
          });
      } else {
        this._helpersPromise = Promise.resolve(undefined);
      }
    }
    return this._helpersPromise;
  }

  async _hydrateStandardRows(renderToken) {
    const pending = this._standardRowViews.filter((view) => !view.attempted);
    if (pending.length === 0) {
      return;
    }
    for (const view of pending) {
      view.attempted = true;
    }

    const helpers = await this._getCardHelpers();
    if (renderToken !== this._renderToken) {
      return;
    }

    for (const view of pending) {
      if (!this._standardRowViews.includes(view)) {
        continue;
      }
      let element;
      if (helpers && typeof helpers.createRowElement === "function") {
        try {
          element = helpers.createRowElement(view.row.config);
        } catch (err) {
          console.warn(
            "[statistic-entities] Failed to create standard entities row",
            err
          );
        }
      }
      if (!element) {
        const fallback = document.createElement("div");
        fallback.className = "standard-row-fallback";
        fallback.textContent =
          view.row.config?.entity || view.row.config?.type || "Unsupported row";
        view.wrapper.appendChild(fallback);
        continue;
      }
      view.element = element;
      if (this._hass) {
        element.hass = this._hass;
      }
      view.wrapper.appendChild(element);
      this._styleNativeRow(view, renderToken).catch(() => {});
    }
  }

  _cleanupStandardRowStyleTimers() {
    for (const view of this._standardRowViews) {
      if (view.styleTimer !== undefined) {
        clearTimeout(view.styleTimer);
        view.styleTimer = undefined;
      }
    }
  }

  _isStandardRowViewActive(view, renderToken) {
    return (
      renderToken === this._renderToken &&
      this._standardRowViews.includes(view)
    );
  }

  async _waitForElement(element) {
    if (!element) {
      return;
    }
    if (
      typeof element.localName === "string" &&
      element.localName.includes("-") &&
      typeof customElements !== "undefined" &&
      typeof customElements.whenDefined === "function"
    ) {
      try {
        await customElements.whenDefined(element.localName);
      } catch (_err) {
        // Ignore and continue with the regular update wait.
      }
    }
    if (
      element.updateComplete &&
      typeof element.updateComplete.then === "function"
    ) {
      try {
        await element.updateComplete;
      } catch (_err) {
        // Ignore update errors; the row will keep retrying.
      }
    }
  }

  _findGenericRows(element) {
    const results = [];
    const visited = new Set();
    const visit = (node) => {
      if (!node || visited.has(node)) {
        return;
      }
      visited.add(node);
      if (node.localName === "hui-generic-entity-row") {
        results.push(node);
        return;
      }
      if (node.shadowRoot) {
        visit(node.shadowRoot);
      }
      if (node.children) {
        for (const child of node.children) {
          visit(child);
        }
      }
    };
    visit(element);
    return results;
  }

  _injectNativeRowStyle(genericRow) {
    const shadowRoot = genericRow.shadowRoot;
    if (!shadowRoot) {
      return false;
    }
    if (shadowRoot.querySelector("style[data-statistic-entities-row-style]")) {
      return true;
    }
    const styleEl = document.createElement("style");
    styleEl.setAttribute("data-statistic-entities-row-style", "");
    styleEl.textContent = NATIVE_ROW_STYLE;
    shadowRoot.appendChild(styleEl);
    return true;
  }

  _injectNativeInputStyle(rowElement) {
    const shadowRoot = rowElement.shadowRoot;
    if (!shadowRoot) {
      return false;
    }
    if (shadowRoot.querySelector("style[data-statistic-entities-input-style]")) {
      return true;
    }
    const styleEl = document.createElement("style");
    styleEl.setAttribute("data-statistic-entities-input-style", "");
    styleEl.textContent = NATIVE_INPUT_STYLE;
    shadowRoot.appendChild(styleEl);
    return true;
  }

  _scheduleNativeRowStyleRetry(view, renderToken) {
    if (view.styleTimer !== undefined) {
      return;
    }
    view.styleTimer = setTimeout(() => {
      view.styleTimer = undefined;
      if (!this._isStandardRowViewActive(view, renderToken)) {
        return;
      }
      this._styleNativeRow(view, renderToken).catch(() => {});
    }, NATIVE_ROW_STYLE_RETRY_MS);
  }

  async _styleNativeRow(view, renderToken) {
    if (!this._isStandardRowViewActive(view, renderToken)) {
      return;
    }
    const element = view.element;
    if (!element) {
      return;
    }

    await this._waitForElement(element);
    if (!this._isStandardRowViewActive(view, renderToken)) {
      return;
    }

    this._injectNativeInputStyle(element);

    const genericRows = this._findGenericRows(element);
    let applied = false;
    for (const genericRow of genericRows) {
      await this._waitForElement(genericRow);
      if (!this._isStandardRowViewActive(view, renderToken)) {
        return;
      }
      if (this._injectNativeRowStyle(genericRow)) {
        applied = true;
      }
    }

    if (applied) {
      view.nativeStyled = true;
      return;
    }

    if (!this._connected) {
      return;
    }
    view.styleAttempts = (view.styleAttempts || 0) + 1;
    if (view.styleAttempts > NATIVE_ROW_STYLE_MAX_ATTEMPTS) {
      return;
    }
    this._scheduleNativeRowStyleRetry(view, renderToken);
  }

  _handleRowVisibilityChanged(event) {
    const rowElement = event.detail?.row;
    const wrapper = rowElement?.parentElement;
    if (wrapper && wrapper.classList.contains("standard-row")) {
      wrapper.hidden = event.detail.value === false;
    }
  }

  _createRowView(row) {
    const element = document.createElement("div");
    element.className = "row";
    element.setAttribute("role", "listitem");
    element.dataset.index = String(row.index);

    const interactive = !isExternalStatistic(row.entity);
    if (interactive) {
      element.classList.add("interactive");
      element.tabIndex = 0;
    }

    const iconWrap = document.createElement("div");
    iconWrap.className = "icon-wrap";
    const iconEl = document.createElement("ha-icon");
    iconEl.className = "entity-icon";
    iconWrap.appendChild(iconEl);

    const infoEl = document.createElement("div");
    infoEl.className = "info";
    const nameEl = document.createElement("span");
    nameEl.className = "name";
    infoEl.appendChild(nameEl);

    const stateEl = document.createElement("div");
    stateEl.className = "state";
    const valueEl = document.createElement("span");
    valueEl.className = "value";
    stateEl.appendChild(valueEl);

    element.append(iconWrap, infoEl, stateEl);

    return { row, element, iconEl, infoEl, nameEl, stateEl, valueEl };
  }

  _createInputRowView(row) {
    const element = document.createElement("div");
    element.className = "row input-row";
    element.setAttribute("role", "listitem");
    element.dataset.index = String(row.index);

    const iconWrap = document.createElement("div");
    iconWrap.className = "icon-wrap";
    const iconEl = document.createElement("ha-icon");
    iconEl.className = "entity-icon";
    iconWrap.appendChild(iconEl);

    const infoEl = document.createElement("div");
    infoEl.className = "info";
    const nameEl = document.createElement("span");
    nameEl.className = "name";
    infoEl.appendChild(nameEl);

    const inputContainer = document.createElement("div");
    inputContainer.className = "input-container";
    const inputEl = document.createElement("input");
    inputEl.type = "text";
    inputEl.autocomplete = "off";
    inputEl.addEventListener("change", () => {
      this._handleInputChange(row, inputEl);
    });
    inputEl.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        inputEl.blur();
      }
    });
    inputContainer.appendChild(inputEl);

    element.append(iconWrap, infoEl, inputContainer);

    return { row, element, iconEl, infoEl, nameEl, inputEl };
  }

  _isElementFocused(element) {
    if (!element) {
      return false;
    }
    const root =
      typeof element.getRootNode === "function" ? element.getRootNode() : document;
    return (
      (root && root.activeElement === element) ||
      document.activeElement === element
    );
  }

  _updateInputRowView(view) {
    const { row, inputEl } = view;
    const icon = this._getRowIcon(row);
    if (view.iconEl.getAttribute("icon") !== icon) {
      view.iconEl.setAttribute("icon", icon);
    }

    const name = this._getRowName(row);
    if (view.nameEl.textContent !== name) {
      view.nameEl.textContent = name;
    }
    if (view.infoEl.title !== name) {
      view.infoEl.title = name;
    }

    const stateObj = this._hass?.states?.[row.entity];
    const attributes = stateObj?.attributes || {};
    inputEl.disabled = !stateObj || stateObj.state === "unavailable";

    const mode = attributes.mode === "password" ? "password" : "text";
    if (inputEl.type !== mode) {
      inputEl.type = mode;
    }

    if (attributes.min != null && Number.isFinite(Number(attributes.min))) {
      inputEl.minLength = Number(attributes.min);
    } else {
      inputEl.removeAttribute("minlength");
    }
    if (attributes.max != null && Number.isFinite(Number(attributes.max))) {
      inputEl.maxLength = Number(attributes.max);
    } else {
      inputEl.removeAttribute("maxlength");
    }
    if (typeof attributes.pattern === "string" && attributes.pattern) {
      inputEl.setAttribute("pattern", attributes.pattern);
    } else {
      inputEl.removeAttribute("pattern");
    }

    if (!this._isElementFocused(inputEl)) {
      const value =
        !stateObj ||
        stateObj.state === "unavailable" ||
        stateObj.state === "unknown"
          ? ""
          : String(stateObj.state);
      if (inputEl.value !== value) {
        inputEl.value = value;
      }
    }
  }

  _handleInputChange(row, inputEl) {
    if (!this._hass) {
      return;
    }
    const stateObj = this._hass.states?.[row.entity];
    if (!stateObj) {
      return;
    }
    const domain = getEntityDomain(row.entity);
    if (!INPUT_ROW_DOMAINS.has(domain)) {
      return;
    }
    const value = inputEl.value ?? "";
    if (value === stateObj.state) {
      return;
    }
    try {
      Promise.resolve(
        this._hass.callService(domain, "set_value", {
          entity_id: row.entity,
          value,
        })
      ).catch((err) => {
        console.warn(
          `[statistic-entities] Failed to set value for ${row.entity}`,
          err
        );
        if (stateObj.state !== "unavailable" && stateObj.state !== "unknown") {
          inputEl.value = String(stateObj.state);
        }
      });
    } catch (err) {
      console.warn(
        `[statistic-entities] Failed to set value for ${row.entity}`,
        err
      );
    }
  }

  _updateView() {
    if (!this._config) {
      return;
    }
    if (!this._statesEl || !this._rowViews) {
      this._renderCard();
    }
    if (!this._headerEl) {
      return;
    }

    const title = this._config.title;
    const icon = this._config.icon;
    const hasHeader = Boolean(title || icon);
    if (hasHeader) {
      this._headerEl.hidden = false;
      if (!this._headerEl.parentNode && this._cardEl && this._statesEl) {
        this._cardEl.insertBefore(this._headerEl, this._statesEl);
      }
      this._titleEl.textContent = title ? String(title) : "";
      if (icon) {
        this._headerIconEl.hidden = false;
        this._headerIconEl.setAttribute("icon", String(icon));
      } else {
        this._headerIconEl.hidden = true;
        this._headerIconEl.removeAttribute("icon");
      }
    } else {
      this._headerEl.hidden = true;
      if (this._headerEl.parentNode) {
        this._headerEl.remove();
      }
    }

    for (const view of this._inputRowViews) {
      this._updateInputRowView(view);
    }

    for (const view of this._rowViews) {
      const { row } = view;
      const icon = this._getRowIcon(row);
      if (view.iconEl.getAttribute("icon") !== icon) {
        view.iconEl.setAttribute("icon", icon);
      }

      const name = this._getRowName(row);
      if (view.nameEl.textContent !== name) {
        view.nameEl.textContent = name;
      }
      if (view.infoEl.title !== name) {
        view.infoEl.title = name;
      }

      const valueInfo = this._resolveRowValue(row);
      if (view.valueEl.textContent !== valueInfo.text) {
        view.valueEl.textContent = valueInfo.text;
      }
      view.stateEl.classList.toggle("error", Boolean(valueInfo.error));
      view.stateEl.classList.toggle("loading", Boolean(valueInfo.loading));
      view.stateEl.title = valueInfo.title || "";
    }
  }

  _scheduleUpdate() {
    if (this._updateScheduled) {
      return;
    }
    this._updateScheduled = true;
    const run = () => {
      this._updateScheduled = false;
      this._updateView();
    };
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(run);
    } else {
      setTimeout(run, 0);
    }
  }

  _hasEnergyRows() {
    return this._rows.some((row) => row.kind === "stat" && row.energy);
  }

  _effectiveEnergyKeys() {
    const keys = new Set();
    for (const row of this._rows) {
      if (row.kind === "stat" && row.energy) {
        keys.add(this._energyConnectionKey(row.collectionKey));
      }
    }
    return keys;
  }

  /**
   * Mirrors the frontend energy collection lookup key on the connection object.
   */
  _energyConnectionKey(collectionKey) {
    if (collectionKey) {
      return `_${collectionKey}`;
    }
    const panelUrl = this._hass?.panelUrl;
    if (panelUrl) {
      return `_${ENERGY_COLLECTION_KEY_PREFIX}${panelUrl}`;
    }
    return "_energy";
  }

  /**
   * Subscribes to the energy date selection collection, if an
   * energy-date-selection card has created it on the same view.
   */
  _ensureEnergySubscriptions() {
    if (!this._hass?.connection || !this._hasEnergyRows()) {
      return;
    }

    const desiredKeys = this._effectiveEnergyKeys();
    for (const [key, unsub] of [...this._energySubs.entries()]) {
      if (!desiredKeys.has(key)) {
        this._unsubscribeEnergy(key, unsub);
      }
    }

    let missing = false;
    for (const key of desiredKeys) {
      if (this._energySubs.has(key)) {
        continue;
      }
      const collection = this._hass.connection[key];
      if (!collection || typeof collection.subscribe !== "function") {
        missing = true;
        continue;
      }

      this._setEnergyPeriod(key, collection.start, collection.end);
      try {
        const unsub = collection.subscribe((data) => {
          const start = data?.start ?? collection.start;
          const end = data?.end ?? collection.end;
          this._setEnergyPeriod(key, start, end);
        });
        this._energySubs.set(key, unsub);
      } catch (err) {
        console.warn(
          `[statistic-entities] Failed to subscribe to energy date selection "${key}"`,
          err
        );
        missing = true;
      }
    }

    if (missing) {
      if (this._energyRetryTimer === undefined && this._connected) {
        this._energyRetryTimer = setTimeout(() => {
          this._energyRetryTimer = undefined;
          if (this._connected && this._hasEnergyRows()) {
            this._ensureEnergySubscriptions();
            this._updateView();
          }
        }, ENERGY_RETRY_INTERVAL_MS);
      }
    } else if (this._energyRetryTimer !== undefined) {
      clearTimeout(this._energyRetryTimer);
      this._energyRetryTimer = undefined;
    }
  }

  _setEnergyPeriod(key, start, end) {
    const previous = this._energyPeriods.get(key);
    const startDate = toValidDate(start);
    let endDate = toValidDate(end);
    if (endDate && endDate.getMilliseconds() === 999) {
      // Energy date selection ends at 23:59:59.999; the recorder expects
      // periods ending at midnight.
      endDate.setMilliseconds(1000);
    }
    if (!startDate && !endDate) {
      return;
    }
    if (
      previous &&
      previous.start?.getTime() === startDate?.getTime() &&
      previous.end?.getTime() === endDate?.getTime()
    ) {
      return;
    }

    this._energyPeriods.set(key, { start: startDate, end: endDate });
    if (this._fetchStarted && this._connected && this._config && this._hass) {
      this._refreshStatistics();
    } else {
      this._updateView();
    }
  }

  _unsubscribeEnergy(key, unsub) {
    this._energySubs.delete(key);
    this._energyPeriods.delete(key);
    if (typeof unsub === "function") {
      try {
        unsub();
      } catch (_err) {
        // Ignore unsubscribe errors from an already closed collection.
      }
    }
  }

  _cleanupEnergySubscriptions() {
    for (const [key, unsub] of [...this._energySubs.entries()]) {
      this._unsubscribeEnergy(key, unsub);
    }
    this._energySubs.clear();
    this._energyPeriods.clear();
    if (this._energyRetryTimer !== undefined) {
      clearTimeout(this._energyRetryTimer);
      this._energyRetryTimer = undefined;
    }
  }

  async _fetchMetadata() {
    if (!this._hass || !this._config || this._metadataLoading) {
      return;
    }
    const ids = [
      ...new Set(
        this._rows
          .filter((row) => row.kind === "stat")
          .map((row) => row.entity)
      ),
    ];
    if (ids.length === 0) {
      this._metadata = new Map();
      this._metadataLoaded = true;
      return;
    }
    const idsKey = ids.join(",");
    if (this._metadataLoaded && this._metadataKey === idsKey) {
      return;
    }

    const hass = this._hass;
    const connection = hass.connection;
    const config = this._config;
    const requestId = ++this._metadataRequestId;
    this._metadataKey = idsKey;
    this._metadataLoading = true;

    try {
      const result = await hass.callWS({
        type: STATISTIC_METADATA_COMMAND,
        statistic_ids: ids,
      });
      if (
        requestId !== this._metadataRequestId ||
        this._config !== config ||
        this._hass?.connection !== connection
      ) {
        return;
      }
      const metadata = new Map();
      for (const item of result || []) {
        if (item && typeof item.statistic_id === "string") {
          metadata.set(item.statistic_id, item);
        }
      }
      this._metadata = metadata;
      this._metadataLoaded = true;
      this._updateView();
    } catch (err) {
      if (
        requestId === this._metadataRequestId &&
        this._config === config &&
        this._hass?.connection === connection
      ) {
        this._metadataLoaded = false;
        console.warn(
          "[statistic-entities] Failed to load statistic metadata",
          err
        );
      }
    } finally {
      if (requestId === this._metadataRequestId) {
        this._metadataLoading = false;
      }
    }
  }

  _buildPeriodPayload(period) {
    if (!period) {
      return undefined;
    }
    if (period.calendar) {
      const calendar = { ...period.calendar };
      if (calendar.period === "week" && !calendar.first_weekday) {
        calendar.first_weekday = firstWeekdayShort(this._hass?.locale);
      }
      return { calendar };
    }
    if (period.fixed_period) {
      return { fixed_period: { ...period.fixed_period } };
    }
    if (period.rolling_window) {
      return {
        rolling_window: {
          duration: { ...period.rolling_window.duration },
          ...(period.rolling_window.offset
            ? { offset: { ...period.rolling_window.offset } }
            : {}),
        },
      };
    }
    return undefined;
  }

  _getRowRequest(row) {
    if (!row || row.kind !== "stat") {
      return undefined;
    }
    if (row.energy) {
      const key = this._energyConnectionKey(row.collectionKey);
      const selection = this._energyPeriods.get(key);
      if (!selection || (!selection.start && !selection.end)) {
        return undefined;
      }
      const fixedPeriod = {};
      if (selection.start) {
        fixedPeriod.start_time = selection.start.toISOString();
      }
      if (selection.end) {
        fixedPeriod.end_time = selection.end.toISOString();
      }
      const payload = { fixed_period: fixedPeriod };
      return {
        key: `${row.entity}|${JSON.stringify(payload)}`,
        payload,
      };
    }

    const payload = this._buildPeriodPayload(row.period);
    if (!payload) {
      return undefined;
    }
    return {
      key: `${row.entity}|${JSON.stringify(payload)}`,
      payload,
    };
  }

  async _refreshStatistics() {
    if (!this._hass || !this._config) {
      return;
    }
    const hass = this._hass;
    const connection = hass.connection;
    const config = this._config;
    const refreshId = ++this._refreshId;

    const requests = new Map();
    for (const row of this._rows) {
      if (row.kind !== "stat") {
        continue;
      }
      const request = this._getRowRequest(row);
      if (!request || requests.has(request.key)) {
        continue;
      }
      requests.set(request.key, {
        entity: row.entity,
        payload: request.payload,
      });
    }

    for (const key of [...this._statsByRequest.keys()]) {
      if (!requests.has(key)) {
        this._statsByRequest.delete(key);
      }
    }
    for (const key of requests.keys()) {
      const existing = this._statsByRequest.get(key);
      this._statsByRequest.set(key, {
        data: existing?.data,
        error: undefined,
        loading: true,
      });
    }
    this._updateView();

    if (requests.size === 0) {
      return;
    }

    await Promise.all(
      [...requests.entries()].map(async ([key, request]) => {
        try {
          const data = await hass.callWS({
            type: STATISTIC_VALUE_COMMAND,
            statistic_id: request.entity,
            ...request.payload,
          });
          if (
            refreshId !== this._refreshId ||
            this._config !== config ||
            this._hass?.connection !== connection
          ) {
            return;
          }
          this._statsByRequest.set(key, {
            data: data || {},
            error: undefined,
            loading: false,
          });
        } catch (err) {
          if (
            refreshId !== this._refreshId ||
            this._config !== config ||
            this._hass?.connection !== connection
          ) {
            return;
          }
          this._statsByRequest.set(key, {
            data: this._statsByRequest.get(key)?.data,
            error: err?.message || String(err),
            loading: false,
          });
        }
      })
    );

    if (
      refreshId === this._refreshId &&
      this._config === config &&
      this._hass?.connection === connection
    ) {
      this._updateView();
    }
  }

  _resolveRowValue(row) {
    const request = this._getRowRequest(row);
    if (!request) {
      return {
        text: LOADING_TEXT,
        loading: true,
        title: row.energy
          ? "Waiting for an energy date selection"
          : "",
      };
    }

    const entry = this._statsByRequest.get(request.key);
    if (!entry || (entry.loading && entry.data === undefined)) {
      return { text: LOADING_TEXT, loading: true, title: "" };
    }
    if (entry.error) {
      return { text: NULL_VALUE_TEXT, error: true, title: entry.error };
    }

    const value = entry.data ? entry.data[row.statType] : undefined;
    if (value === undefined) {
      return { text: "", title: "" };
    }
    if (value === null) {
      return { text: NULL_VALUE_TEXT, title: "" };
    }

    const formatted =
      typeof value === "number" && Number.isFinite(value)
        ? formatStatisticNumber(value, this._hass, row.entity)
        : String(value);
    const unit = this._getRowUnit(row);
    return {
      text: unit ? `${formatted} ${unit}` : formatted,
      title: "",
    };
  }

  _getRowIcon(row) {
    if (row.icon) {
      return String(row.icon);
    }
    const stateObj = this._hass?.states?.[row.entity];
    if (stateObj?.attributes?.icon) {
      return stateObj.attributes.icon;
    }
    if (INPUT_ROW_DOMAINS.has(getEntityDomain(row.entity))) {
      return "mdi:form-textbox";
    }
    const deviceClass = stateObj?.attributes?.device_class;
    if (deviceClass && DEVICE_CLASS_ICONS[deviceClass]) {
      return DEVICE_CLASS_ICONS[deviceClass];
    }
    return DEFAULT_ROW_ICON;
  }

  _getRowName(row) {
    const stateObj = this._hass?.states?.[row.entity];
    if (typeof row.name === "string" && row.name) {
      return row.name;
    }
    if (row.name && stateObj && typeof this._hass?.formatEntityName === "function") {
      try {
        const formatted = this._hass.formatEntityName(stateObj, row.name);
        if (formatted) {
          return formatted;
        }
      } catch (_err) {
        // Fall through to the default name resolution.
      }
    }
    if (row.name) {
      return String(row.name);
    }
    if (stateObj?.attributes?.friendly_name) {
      return stateObj.attributes.friendly_name;
    }
    const metadata = this._metadata.get(row.entity);
    if (metadata?.name) {
      return metadata.name;
    }
    return row.entity;
  }

  _getRowUnit(row) {
    if (row.unit !== undefined && row.unit !== null) {
      return String(row.unit);
    }
    const stateObj = this._hass?.states?.[row.entity];
    let unit = stateObj?.attributes?.unit_of_measurement;
    if (unit === undefined) {
      unit = this._metadata.get(row.entity)?.statistics_unit_of_measurement;
    }
    return unit ?? "";
  }

  _handleRowClick(event) {
    const target = event.target;
    const rowEl =
      target && typeof target.closest === "function"
        ? target.closest(".row")
        : null;
    if (!rowEl || !rowEl.classList.contains("interactive")) {
      return;
    }
    const row = this._rows[Number(rowEl.dataset.index)];
    if (row) {
      this._showMoreInfo(row.entity);
    }
  }

  _handleRowKeydown(event) {
    if (event.key !== "Enter" && event.key !== " ") {
      return;
    }
    const target = event.target;
    const rowEl =
      target && typeof target.closest === "function"
        ? target.closest(".row")
        : null;
    if (!rowEl || !rowEl.classList.contains("interactive")) {
      return;
    }
    event.preventDefault();
    const row = this._rows[Number(rowEl.dataset.index)];
    if (row) {
      this._showMoreInfo(row.entity);
    }
  }

  _showMoreInfo(entityId) {
    this.dispatchEvent(
      new CustomEvent("hass-more-info", {
        detail: { entityId },
        bubbles: true,
        composed: true,
      })
    );
  }
}

if (!customElements.get(CARD_TYPE)) {
  customElements.define(CARD_TYPE, StatisticEntitiesCard);
}

window.customCards = window.customCards || [];
if (!window.customCards.some((card) => card.type === CARD_TYPE)) {
  window.customCards.push({
    type: CARD_TYPE,
    name: "Statistic Entities",
    description:
      "Displays Home Assistant statistic values for entities in an entities-card style layout.",
    preview: false,
  });
}

