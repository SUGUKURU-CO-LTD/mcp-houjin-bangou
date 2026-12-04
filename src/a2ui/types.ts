import { randomUUID } from 'node:crypto';

export const A2UI_VERSION = '1.0' as const;
export const A2UI_BASIC_CATALOG_ID =
  'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json' as const;
export const A2UI_MIME_TYPE = 'application/a2ui+json' as const;

export const STANDARD_BASIC_COMPONENTS = [
  'Text',
  'Image',
  'Icon',
  'Video',
  'AudioPlayer',
  'Row',
  'Column',
  'List',
  'Card',
  'Tabs',
  'Modal',
  'Divider',
  'Button',
  'TextField',
  'CheckBox',
  'ChoicePicker',
  'Slider',
  'DateTimeInput',
] as const;

export type StandardBasicComponentType = (typeof STANDARD_BASIC_COMPONENTS)[number];

export const BASIC_ICON_NAMES = [
  'accountCircle',
  'add',
  'arrowBack',
  'arrowForward',
  'attachFile',
  'calendarToday',
  'call',
  'camera',
  'check',
  'close',
  'delete',
  'download',
  'edit',
  'event',
  'error',
  'fastForward',
  'favorite',
  'favoriteOff',
  'folder',
  'help',
  'home',
  'info',
  'locationOn',
  'lock',
  'lockOpen',
  'mail',
  'menu',
  'moreVert',
  'moreHoriz',
  'notificationsOff',
  'notifications',
  'pause',
  'payment',
  'person',
  'phone',
  'photo',
  'play',
  'print',
  'refresh',
  'rewind',
  'search',
  'send',
  'settings',
  'share',
  'shoppingCart',
  'skipNext',
  'skipPrevious',
  'star',
  'starHalf',
  'starOff',
  'stop',
  'upload',
  'visibility',
  'visibilityOff',
  'volumeDown',
  'volumeMute',
  'volumeOff',
  'volumeUp',
  'warning',
] as const;

export type BasicIconName = (typeof BASIC_ICON_NAMES)[number];

export type A2uiWorkflowSlug =
  'corporate-card' | 'invoice-card' | 'counterparty-card' | 'search-results' | 'batch-results';

export type ComponentId = string;

export interface DataBinding {
  '@path': string;
}

export interface FunctionCallBase {
  catalogId?: string;
}

export interface IndexSystemFunction extends FunctionCallBase {
  '@call': '@index';
  args?: {
    offset?: DynamicNumber;
  };
}

export interface RequiredFunctionCall extends FunctionCallBase {
  '@call': 'required';
  args: {
    value: unknown;
  };
}

export interface RegexFunctionCall extends FunctionCallBase {
  '@call': 'regex';
  args: {
    value: DynamicString;
    pattern: string;
  };
}

export interface LengthFunctionCall extends FunctionCallBase {
  '@call': 'length';
  args: {
    value: DynamicString;
    min?: number;
    max?: number;
  };
}

export interface NumericFunctionCall extends FunctionCallBase {
  '@call': 'numeric';
  args: {
    value: DynamicNumber;
    min?: number;
    max?: number;
  };
}

export interface EmailFunctionCall extends FunctionCallBase {
  '@call': 'email';
  args: {
    value: DynamicString;
  };
}

export interface FormatStringFunctionCall extends FunctionCallBase {
  '@call': 'formatString';
  args: {
    value: DynamicString;
  };
}

export interface FormatNumberFunctionCall extends FunctionCallBase {
  '@call': 'formatNumber';
  args: {
    value: DynamicNumber;
    decimals?: DynamicNumber;
    grouping?: DynamicBoolean;
  };
}

export interface FormatCurrencyFunctionCall extends FunctionCallBase {
  '@call': 'formatCurrency';
  args: {
    value: DynamicNumber;
    currency: DynamicString;
    decimals?: DynamicNumber;
    grouping?: DynamicBoolean;
  };
}

export interface FormatDateFunctionCall extends FunctionCallBase {
  '@call': 'formatDate';
  args: {
    value: DynamicValue;
    format: DynamicString;
  };
}

export interface PluralizeFunctionCall extends FunctionCallBase {
  '@call': 'pluralize';
  args: {
    value: DynamicNumber;
    zero?: DynamicString;
    one?: DynamicString;
    two?: DynamicString;
    few?: DynamicString;
    many?: DynamicString;
    other: DynamicString;
  };
}

export interface OpenUrlFunctionCall extends FunctionCallBase {
  '@call': 'openUrl';
  args: {
    url: DynamicString;
  };
}

export interface AndFunctionCall extends FunctionCallBase {
  '@call': 'and';
  args: {
    values: DynamicBoolean[];
  };
}

export interface OrFunctionCall extends FunctionCallBase {
  '@call': 'or';
  args: {
    values: DynamicBoolean[];
  };
}

export interface NotFunctionCall extends FunctionCallBase {
  '@call': 'not';
  args: {
    value: DynamicBoolean;
  };
}

export type FunctionCall =
  | IndexSystemFunction
  | RequiredFunctionCall
  | RegexFunctionCall
  | LengthFunctionCall
  | NumericFunctionCall
  | EmailFunctionCall
  | FormatStringFunctionCall
  | FormatNumberFunctionCall
  | FormatCurrencyFunctionCall
  | FormatDateFunctionCall
  | PluralizeFunctionCall
  | OpenUrlFunctionCall
  | AndFunctionCall
  | OrFunctionCall
  | NotFunctionCall;

export type DynamicString = string | DataBinding | FunctionCall;
export type DynamicNumber = number | DataBinding | FunctionCall;
export type DynamicBoolean = boolean | DataBinding | FunctionCall;
export type DynamicStringList = string[] | DataBinding | FunctionCall;
export type DynamicValue =
  string | number | boolean | unknown[] | Record<string, unknown> | DataBinding | FunctionCall;

export interface CheckRule {
  condition: DataBinding | FunctionCall;
  message?: string;
}

export interface EventAction {
  event: {
    name: string;
    userMessage?: DynamicString;
    context?: Record<string, DynamicValue>;
  };
}

export interface FunctionCallAction {
  functionCall: FunctionCall;
}

export type Action = EventAction | FunctionCallAction;

export interface ChildListTemplate {
  componentId: ComponentId;
  path: string;
}

export type ChildList = ComponentId[] | ChildListTemplate;

export interface AccessibilityAttributes {
  label?: DynamicString;
  description?: DynamicString;
  live?: 'off' | 'polite' | 'assertive';
  hidden?: DynamicBoolean;
}

export interface ComponentMetadata {
  extensions?: Record<string, unknown>;
}

export interface ComponentCommon {
  id: ComponentId;
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  '@metadata'?: ComponentMetadata;
}

export interface TextComponent extends ComponentCommon {
  component: 'Text';
  text: DynamicString;
  variant?: 'caption' | 'body';
  weight?: number;
}

export interface ImageComponent extends ComponentCommon {
  component: 'Image';
  url: DynamicString;
  description?: DynamicString;
  fit?: 'contain' | 'cover' | 'fill' | 'none' | 'scaleDown';
  variant?: 'icon' | 'avatar' | 'smallFeature' | 'mediumFeature' | 'largeFeature' | 'header';
  weight?: number;
}

export interface IconComponent extends ComponentCommon {
  component: 'Icon';
  name: BasicIconName | { svgPath: DynamicString } | DataBinding;
  weight?: number;
}

export interface VideoComponent extends ComponentCommon {
  component: 'Video';
  url: DynamicString;
  posterUrl?: DynamicString;
  weight?: number;
}

export interface AudioPlayerComponent extends ComponentCommon {
  component: 'AudioPlayer';
  url: DynamicString;
  description?: DynamicString;
  weight?: number;
}

export interface RowComponent extends ComponentCommon {
  component: 'Row';
  children: ChildList;
  justify?: 'center' | 'end' | 'spaceAround' | 'spaceBetween' | 'spaceEvenly' | 'start' | 'stretch';
  align?: 'start' | 'center' | 'end' | 'stretch';
  weight?: number;
}

export interface ColumnComponent extends ComponentCommon {
  component: 'Column';
  children: ChildList;
  justify?: 'start' | 'center' | 'end' | 'spaceBetween' | 'spaceAround' | 'spaceEvenly' | 'stretch';
  align?: 'center' | 'end' | 'start' | 'stretch';
  weight?: number;
}

export interface ListComponent extends ComponentCommon {
  component: 'List';
  children: ChildList;
  direction?: 'vertical' | 'horizontal';
  align?: 'start' | 'center' | 'end' | 'stretch';
  weight?: number;
}

export interface CardComponent extends ComponentCommon {
  component: 'Card';
  child: ComponentId;
  weight?: number;
}

export interface TabItem {
  title: DynamicString;
  child: ComponentId;
}

export interface TabsComponent extends ComponentCommon {
  component: 'Tabs';
  tabs: TabItem[];
  weight?: number;
}

export interface ModalComponent extends ComponentCommon {
  component: 'Modal';
  trigger: ComponentId;
  content: ComponentId;
  weight?: number;
}

export interface DividerComponent extends ComponentCommon {
  component: 'Divider';
  axis?: 'horizontal' | 'vertical';
  weight?: number;
}

export interface ButtonComponent extends ComponentCommon {
  component: 'Button';
  child: ComponentId;
  action: Action;
  variant?: 'default' | 'primary' | 'borderless';
  '@checks'?: CheckRule[];
  weight?: number;
}

export interface TextFieldComponent extends ComponentCommon {
  component: 'TextField';
  label: DynamicString;
  value: DynamicString;
  placeholder?: DynamicString;
  variant?: 'longText' | 'number' | 'shortText' | 'obscured';
  '@checks'?: CheckRule[];
  weight?: number;
}

export interface CheckBoxComponent extends ComponentCommon {
  component: 'CheckBox';
  label: DynamicString;
  value: DynamicBoolean;
  '@checks'?: CheckRule[];
  weight?: number;
}

export interface ChoicePickerOption {
  label: DynamicString;
  value: string;
}

export interface ChoicePickerComponent extends ComponentCommon {
  component: 'ChoicePicker';
  options: ChoicePickerOption[];
  value: DynamicStringList;
  label?: DynamicString;
  variant?: 'multipleSelection' | 'mutuallyExclusive';
  displayStyle?: 'checkbox' | 'chips';
  filterable?: boolean;
  '@checks'?: CheckRule[];
  weight?: number;
}

export interface SliderComponent extends ComponentCommon {
  component: 'Slider';
  value: DynamicNumber;
  max: number;
  min?: number;
  steps?: number;
  label?: DynamicString;
  '@checks'?: CheckRule[];
  weight?: number;
}

export interface DateTimeInputComponent extends ComponentCommon {
  component: 'DateTimeInput';
  value: DynamicString;
  enableDate?: boolean;
  enableTime?: boolean;
  min?: DynamicString;
  max?: DynamicString;
  label?: DynamicString;
  '@checks'?: CheckRule[];
  weight?: number;
}

export type A2uiComponent =
  | TextComponent
  | ImageComponent
  | IconComponent
  | VideoComponent
  | AudioPlayerComponent
  | RowComponent
  | ColumnComponent
  | ListComponent
  | CardComponent
  | TabsComponent
  | ModalComponent
  | DividerComponent
  | ButtonComponent
  | TextFieldComponent
  | CheckBoxComponent
  | ChoicePickerComponent
  | SliderComponent
  | DateTimeInputComponent;

export interface CreateSurfaceMessage {
  version: typeof A2UI_VERSION;
  createSurface: {
    surfaceId: string;
    catalogId: typeof A2UI_BASIC_CATALOG_ID;
    sendDataModel?: boolean;
    components?: A2uiComponent[];
    dataModel?: Record<string, unknown>;
    metadata?: {
      extensions?: Record<string, unknown>;
    };
  };
}

export interface UpdateComponentsMessage {
  version: typeof A2UI_VERSION;
  updateComponents: {
    surfaceId: string;
    components: A2uiComponent[];
  };
}

export interface UpdateDataModelMessage {
  version: typeof A2UI_VERSION;
  updateDataModel: {
    surfaceId: string;
    path?: string;
    value: unknown;
  };
}

export type A2uiMessage = CreateSurfaceMessage | UpdateComponentsMessage | UpdateDataModelMessage;

export interface A2uiEmbeddedResource {
  type: 'resource';
  resource: {
    uri: `a2ui://houjin-bangou/${A2uiWorkflowSlug}/${string}`;
    mimeType: typeof A2UI_MIME_TYPE;
    text: string;
  };
  annotations: {
    audience: ['user'];
  };
}

const UAX31_START_RE = /^[\p{XID_Start}_]/u;
const NON_UAX31_CONTINUE_RE = /[^\p{XID_Continue}]/gu;

export function generateSurfaceId(prefix: string): string {
  const uuidHex = randomUUID().replace(/-/g, '');
  const sanitized = prefix.replace(NON_UAX31_CONTINUE_RE, '_');
  const safePrefix =
    sanitized.length > 0 && UAX31_START_RE.test(sanitized) ? sanitized : `s_${sanitized}`;
  return `${safePrefix}${uuidHex}`;
}
