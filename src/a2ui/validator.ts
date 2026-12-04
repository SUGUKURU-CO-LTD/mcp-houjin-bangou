import { z } from 'zod';
import {
  A2UI_BASIC_CATALOG_ID,
  A2UI_MIME_TYPE,
  A2UI_VERSION,
  BASIC_ICON_NAMES,
  type A2uiComponent,
  type A2uiEmbeddedResource,
  type A2uiMessage,
  type A2uiWorkflowSlug,
  type ChildList,
} from './types.js';

export const UAX31_IDENTIFIER_RE = /^[\p{XID_Start}_][\p{XID_Continue}]*$/u;
const RESERVED_AT_KEY_RE = /^@([^@]|$)/;
const SURFACE_ID_RE = /^[^\s/?#]+$/;
const URI_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TIME_RE = /^\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$/;
const ISO_DATE_TIME_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function isValidUri(value: string): boolean {
  if (!URI_SCHEME_RE.test(value)) return false;
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

function isValidIsoDateOrTime(value: string): boolean {
  if (ISO_DATE_RE.test(value)) {
    const [y, m, d] = value.split('-').map(Number);
    const dt = new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === (m ?? 1) - 1 && dt.getUTCDate() === d;
  }
  if (ISO_TIME_RE.test(value)) {
    return true;
  }
  if (ISO_DATE_TIME_RE.test(value)) {
    return !Number.isNaN(Date.parse(value));
  }
  return false;
}

const ComponentIdSchema = z
  .string()
  .regex(
    UAX31_IDENTIFIER_RE,
    'Component id must be a valid UAX #31 identifier (no hyphens or invalid characters)',
  );

const SurfaceIdSchema = z
  .string()
  .min(1, 'surfaceId must be non-empty')
  .regex(
    SURFACE_ID_RE,
    'surfaceId must not contain whitespace or URI reserved characters (/, ?, #)',
  );

const DataBindingSchema = z
  .object({
    '@path': z.string(),
  })
  .strict();

const ExtensionsSchema = z.record(z.string(), z.unknown()).superRefine((obj, ctx) => {
  for (const key of Object.keys(obj)) {
    if (!UAX31_IDENTIFIER_RE.test(key)) {
      ctx.addIssue({
        code: 'custom',
        message: `Extension key "${key}" must be a valid UAX #31 identifier`,
      });
    }
  }
});

const MetadataSchema = z
  .object({
    extensions: ExtensionsSchema.optional(),
  })
  .strict();

const PlainDynamicObjectSchema = z.record(z.string(), z.unknown()).superRefine((obj, ctx) => {
  for (const key of Object.keys(obj)) {
    if (key === '@path' || key === '@call' || RESERVED_AT_KEY_RE.test(key)) {
      ctx.addIssue({
        code: 'custom',
        message: `Invalid dynamic object property "${key}"`,
      });
    }
  }
});

const DynamicStringSchema: z.ZodType<unknown> = z.lazy(() =>
  z.union([z.string(), DataBindingSchema, FunctionCallSchema]),
);

const DynamicNumberSchema: z.ZodType<unknown> = z.lazy(() =>
  z.union([z.number().finite(), DataBindingSchema, FunctionCallSchema]),
);

const DynamicBooleanSchema: z.ZodType<unknown> = z.lazy(() =>
  z.union([z.boolean(), DataBindingSchema, FunctionCallSchema]),
);

const DynamicStringListSchema: z.ZodType<unknown> = z.lazy(() =>
  z.union([z.array(z.string()), DataBindingSchema, FunctionCallSchema]),
);

const DynamicValueSchema: z.ZodType<unknown> = z.lazy(() =>
  z.union([
    z.string(),
    z.number().finite(),
    z.boolean(),
    z.array(z.unknown()),
    DataBindingSchema,
    FunctionCallSchema,
    PlainDynamicObjectSchema,
  ]),
);

const IndexSystemFunctionSchema = z
  .object({
    '@call': z.literal('@index'),
    catalogId: z.string().optional(),
    args: z
      .object({
        offset: DynamicNumberSchema.optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const RequiredFunctionSchema = z
  .object({
    '@call': z.literal('required'),
    catalogId: z.string().optional(),
    args: z
      .object({
        value: z.unknown(),
      })
      .strict()
      .refine((args) => Object.prototype.hasOwnProperty.call(args, 'value'), {
        message: 'required() requires "value" argument',
      }),
  })
  .strict();

const RegexFunctionSchema = z
  .object({
    '@call': z.literal('regex'),
    catalogId: z.string().optional(),
    args: z
      .object({
        value: DynamicStringSchema,
        pattern: z.string(),
      })
      .strict(),
  })
  .strict();

const LengthFunctionSchema = z
  .object({
    '@call': z.literal('length'),
    catalogId: z.string().optional(),
    args: z
      .object({
        value: DynamicStringSchema,
        min: z.number().int().min(0).optional(),
        max: z.number().int().min(0).optional(),
      })
      .strict()
      .refine((args) => args.min !== undefined || args.max !== undefined, {
        message: 'length() requires "min" or "max"',
      }),
  })
  .strict();

const NumericFunctionSchema = z
  .object({
    '@call': z.literal('numeric'),
    catalogId: z.string().optional(),
    args: z
      .object({
        value: DynamicNumberSchema,
        min: z.number().finite().optional(),
        max: z.number().finite().optional(),
      })
      .strict()
      .refine((args) => args.min !== undefined || args.max !== undefined, {
        message: 'numeric() requires "min" or "max"',
      }),
  })
  .strict();

const EmailFunctionSchema = z
  .object({
    '@call': z.literal('email'),
    catalogId: z.string().optional(),
    args: z
      .object({
        value: DynamicStringSchema,
      })
      .strict(),
  })
  .strict();

const FormatStringFunctionSchema = z
  .object({
    '@call': z.literal('formatString'),
    catalogId: z.string().optional(),
    args: z
      .object({
        value: DynamicStringSchema,
      })
      .strict(),
  })
  .strict();

const FormatNumberFunctionSchema = z
  .object({
    '@call': z.literal('formatNumber'),
    catalogId: z.string().optional(),
    args: z
      .object({
        value: DynamicNumberSchema,
        decimals: DynamicNumberSchema.optional(),
        grouping: DynamicBooleanSchema.optional(),
      })
      .strict(),
  })
  .strict();

const FormatCurrencyFunctionSchema = z
  .object({
    '@call': z.literal('formatCurrency'),
    catalogId: z.string().optional(),
    args: z
      .object({
        value: DynamicNumberSchema,
        currency: DynamicStringSchema,
        decimals: DynamicNumberSchema.optional(),
        grouping: DynamicBooleanSchema.optional(),
      })
      .strict(),
  })
  .strict();

const FormatDateFunctionSchema = z
  .object({
    '@call': z.literal('formatDate'),
    catalogId: z.string().optional(),
    args: z
      .object({
        value: DynamicValueSchema,
        format: DynamicStringSchema,
      })
      .strict(),
  })
  .strict();

const PluralizeFunctionSchema = z
  .object({
    '@call': z.literal('pluralize'),
    catalogId: z.string().optional(),
    args: z
      .object({
        value: DynamicNumberSchema,
        zero: DynamicStringSchema.optional(),
        one: DynamicStringSchema.optional(),
        two: DynamicStringSchema.optional(),
        few: DynamicStringSchema.optional(),
        many: DynamicStringSchema.optional(),
        other: DynamicStringSchema,
      })
      .strict(),
  })
  .strict();

const OpenUrlFunctionSchema = z
  .object({
    '@call': z.literal('openUrl'),
    catalogId: z.string().optional(),
    args: z
      .object({
        url: z.union([
          z.string().refine(isValidUri, 'openUrl.args.url must be a valid URI'),
          DataBindingSchema,
          z.lazy(() => FunctionCallSchema),
        ]),
      })
      .strict(),
  })
  .strict();

const AndFunctionSchema = z
  .object({
    '@call': z.literal('and'),
    catalogId: z.string().optional(),
    args: z
      .object({
        values: z.array(DynamicBooleanSchema).min(2),
      })
      .strict(),
  })
  .strict();

const OrFunctionSchema = z
  .object({
    '@call': z.literal('or'),
    catalogId: z.string().optional(),
    args: z
      .object({
        values: z.array(DynamicBooleanSchema).min(2),
      })
      .strict(),
  })
  .strict();

const NotFunctionSchema = z
  .object({
    '@call': z.literal('not'),
    catalogId: z.string().optional(),
    args: z
      .object({
        value: DynamicBooleanSchema,
      })
      .strict(),
  })
  .strict();

const FunctionCallSchema: z.ZodType<unknown> = z.discriminatedUnion('@call', [
  IndexSystemFunctionSchema,
  RequiredFunctionSchema,
  RegexFunctionSchema,
  LengthFunctionSchema,
  NumericFunctionSchema,
  EmailFunctionSchema,
  FormatStringFunctionSchema,
  FormatNumberFunctionSchema,
  FormatCurrencyFunctionSchema,
  FormatDateFunctionSchema,
  PluralizeFunctionSchema,
  OpenUrlFunctionSchema,
  AndFunctionSchema,
  OrFunctionSchema,
  NotFunctionSchema,
]);

const AccessibilityAttributesSchema = z
  .object({
    label: DynamicStringSchema.optional(),
    description: DynamicStringSchema.optional(),
    live: z.enum(['off', 'polite', 'assertive']).optional(),
    hidden: DynamicBooleanSchema.optional(),
  })
  .strict();

const CheckRuleSchema = z
  .object({
    condition: z.union([DataBindingSchema, FunctionCallSchema]),
    message: z.string().optional(),
  })
  .strict();

const ActionSchema = z.union([
  z
    .object({
      event: z
        .object({
          name: z.string().min(1),
          userMessage: DynamicStringSchema.optional(),
          context: z.record(z.string(), DynamicValueSchema).optional(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      functionCall: FunctionCallSchema,
    })
    .strict(),
]);

const ChildListSchema = z.union([
  z.array(ComponentIdSchema),
  z
    .object({
      componentId: ComponentIdSchema,
      path: z.string(),
    })
    .strict(),
]);

const componentCommonShape = {
  id: ComponentIdSchema,
  '@catalogId': z.string().optional(),
  '@accessibility': AccessibilityAttributesSchema.optional(),
  '@metadata': MetadataSchema.optional(),
  weight: z.number().finite().optional(),
};

const TextComponentSchema = z
  .object({
    ...componentCommonShape,
    component: z.literal('Text'),
    text: DynamicStringSchema,
    variant: z.enum(['caption', 'body']).optional(),
  })
  .strict();

const ImageComponentSchema = z
  .object({
    ...componentCommonShape,
    component: z.literal('Image'),
    url: DynamicStringSchema,
    description: DynamicStringSchema.optional(),
    fit: z.enum(['contain', 'cover', 'fill', 'none', 'scaleDown']).optional(),
    variant: z
      .enum(['icon', 'avatar', 'smallFeature', 'mediumFeature', 'largeFeature', 'header'])
      .optional(),
  })
  .strict();

const IconComponentSchema = z
  .object({
    ...componentCommonShape,
    component: z.literal('Icon'),
    name: z.union([
      z.enum(BASIC_ICON_NAMES),
      z.object({ svgPath: DynamicStringSchema }).strict(),
      DataBindingSchema,
    ]),
  })
  .strict();

const VideoComponentSchema = z
  .object({
    ...componentCommonShape,
    component: z.literal('Video'),
    url: DynamicStringSchema,
    posterUrl: DynamicStringSchema.optional(),
  })
  .strict();

const AudioPlayerComponentSchema = z
  .object({
    ...componentCommonShape,
    component: z.literal('AudioPlayer'),
    url: DynamicStringSchema,
    description: DynamicStringSchema.optional(),
  })
  .strict();

const RowComponentSchema = z
  .object({
    ...componentCommonShape,
    component: z.literal('Row'),
    children: ChildListSchema,
    justify: z
      .enum(['center', 'end', 'spaceAround', 'spaceBetween', 'spaceEvenly', 'start', 'stretch'])
      .optional(),
    align: z.enum(['start', 'center', 'end', 'stretch']).optional(),
  })
  .strict();

const ColumnComponentSchema = z
  .object({
    ...componentCommonShape,
    component: z.literal('Column'),
    children: ChildListSchema,
    justify: z
      .enum(['start', 'center', 'end', 'spaceBetween', 'spaceAround', 'spaceEvenly', 'stretch'])
      .optional(),
    align: z.enum(['center', 'end', 'start', 'stretch']).optional(),
  })
  .strict();

const ListComponentSchema = z
  .object({
    ...componentCommonShape,
    component: z.literal('List'),
    children: ChildListSchema,
    direction: z.enum(['vertical', 'horizontal']).optional(),
    align: z.enum(['start', 'center', 'end', 'stretch']).optional(),
  })
  .strict();

const CardComponentSchema = z
  .object({
    ...componentCommonShape,
    component: z.literal('Card'),
    child: ComponentIdSchema,
  })
  .strict();

const TabsComponentSchema = z
  .object({
    ...componentCommonShape,
    component: z.literal('Tabs'),
    tabs: z
      .array(
        z
          .object({
            title: DynamicStringSchema,
            child: ComponentIdSchema,
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

const ModalComponentSchema = z
  .object({
    ...componentCommonShape,
    component: z.literal('Modal'),
    trigger: ComponentIdSchema,
    content: ComponentIdSchema,
  })
  .strict();

const DividerComponentSchema = z
  .object({
    ...componentCommonShape,
    component: z.literal('Divider'),
    axis: z.enum(['horizontal', 'vertical']).optional(),
  })
  .strict();

const ButtonComponentSchema = z
  .object({
    ...componentCommonShape,
    component: z.literal('Button'),
    child: ComponentIdSchema,
    action: ActionSchema,
    variant: z.enum(['default', 'primary', 'borderless']).optional(),
    '@checks': z.array(CheckRuleSchema).optional(),
  })
  .strict();

const TextFieldComponentSchema = z
  .object({
    ...componentCommonShape,
    component: z.literal('TextField'),
    label: DynamicStringSchema,
    value: DynamicStringSchema,
    placeholder: DynamicStringSchema.optional(),
    variant: z.enum(['longText', 'number', 'shortText', 'obscured']).optional(),
    '@checks': z.array(CheckRuleSchema).optional(),
  })
  .strict();

const CheckBoxComponentSchema = z
  .object({
    ...componentCommonShape,
    component: z.literal('CheckBox'),
    label: DynamicStringSchema,
    value: DynamicBooleanSchema,
    '@checks': z.array(CheckRuleSchema).optional(),
  })
  .strict();

const ChoicePickerComponentSchema = z
  .object({
    ...componentCommonShape,
    component: z.literal('ChoicePicker'),
    options: z.array(
      z
        .object({
          label: DynamicStringSchema,
          value: z.string(),
        })
        .strict(),
    ),
    value: DynamicStringListSchema,
    label: DynamicStringSchema.optional(),
    variant: z.enum(['multipleSelection', 'mutuallyExclusive']).optional(),
    displayStyle: z.enum(['checkbox', 'chips']).optional(),
    filterable: z.boolean().optional(),
    '@checks': z.array(CheckRuleSchema).optional(),
  })
  .strict();

const SliderComponentSchema = z
  .object({
    ...componentCommonShape,
    component: z.literal('Slider'),
    value: DynamicNumberSchema,
    max: z.number().finite(),
    min: z.number().finite().optional(),
    steps: z.number().int().min(1).optional(),
    label: DynamicStringSchema.optional(),
    '@checks': z.array(CheckRuleSchema).optional(),
  })
  .strict();

const DateTimeBoundSchema = z.union([
  z
    .string()
    .refine(isValidIsoDateOrTime, 'DateTimeInput min/max string must be ISO 8601 date/time'),
  DataBindingSchema,
  FunctionCallSchema,
]);

const DateTimeInputComponentSchema = z
  .object({
    ...componentCommonShape,
    component: z.literal('DateTimeInput'),
    value: DynamicStringSchema,
    enableDate: z.boolean().optional(),
    enableTime: z.boolean().optional(),
    min: DateTimeBoundSchema.optional(),
    max: DateTimeBoundSchema.optional(),
    label: DynamicStringSchema.optional(),
    '@checks': z.array(CheckRuleSchema).optional(),
  })
  .strict();

const ComponentSchema = z.discriminatedUnion('component', [
  TextComponentSchema,
  ImageComponentSchema,
  IconComponentSchema,
  VideoComponentSchema,
  AudioPlayerComponentSchema,
  RowComponentSchema,
  ColumnComponentSchema,
  ListComponentSchema,
  CardComponentSchema,
  TabsComponentSchema,
  ModalComponentSchema,
  DividerComponentSchema,
  ButtonComponentSchema,
  TextFieldComponentSchema,
  CheckBoxComponentSchema,
  ChoicePickerComponentSchema,
  SliderComponentSchema,
  DateTimeInputComponentSchema,
]);

const CreateSurfaceMessageSchema = z
  .object({
    version: z.literal(A2UI_VERSION),
    createSurface: z
      .object({
        surfaceId: SurfaceIdSchema,
        catalogId: z.literal(A2UI_BASIC_CATALOG_ID),
        sendDataModel: z.boolean().optional(),
        components: z.array(ComponentSchema).min(1).optional(),
        dataModel: z.record(z.string(), z.unknown()).optional(),
        metadata: MetadataSchema.optional(),
      })
      .strict(),
  })
  .strict();

const UpdateComponentsMessageSchema = z
  .object({
    version: z.literal(A2UI_VERSION),
    updateComponents: z
      .object({
        surfaceId: SurfaceIdSchema,
        components: z.array(ComponentSchema).min(1),
      })
      .strict(),
  })
  .strict();

const UpdateDataModelMessageSchema = z
  .object({
    version: z.literal(A2UI_VERSION),
    updateDataModel: z
      .object({
        surfaceId: SurfaceIdSchema,
        path: z.string().optional(),
        value: z.unknown(),
      })
      .strict()
      .refine((obj) => Object.prototype.hasOwnProperty.call(obj, 'value'), {
        message: 'updateDataModel.value is required',
      }),
  })
  .strict();

const A2uiMessageSchema = z.union([
  CreateSurfaceMessageSchema,
  UpdateComponentsMessageSchema,
  UpdateDataModelMessageSchema,
]);

interface ChildEdge {
  childId: string;
  isTemplateRoot: boolean;
}

function getChildEdges(component: A2uiComponent): ChildEdge[] {
  const collectChildList = (children: ChildList): ChildEdge[] => {
    if (Array.isArray(children)) {
      return children.map((childId) => ({ childId, isTemplateRoot: false }));
    }
    return [{ childId: children.componentId, isTemplateRoot: true }];
  };

  switch (component.component) {
    case 'Row':
    case 'Column':
    case 'List':
      return collectChildList(component.children);
    case 'Card':
    case 'Button':
      return [{ childId: component.child, isTemplateRoot: false }];
    case 'Modal':
      return [
        { childId: component.trigger, isTemplateRoot: false },
        { childId: component.content, isTemplateRoot: false },
      ];
    case 'Tabs':
      return component.tabs.map((tab) => ({ childId: tab.child, isTemplateRoot: false }));
    default:
      return [];
  }
}

function containsIndexCall(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(containsIndexCall);
  }
  if (value !== null && typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    if (rec['@call'] === '@index') {
      return true;
    }
    return Object.values(rec).some(containsIndexCall);
  }
  return false;
}

function validateComponentGraph(components: A2uiComponent[]): void {
  const byId = new Map<string, A2uiComponent>();
  for (const comp of components) {
    if (byId.has(comp.id)) {
      throw new Error(`Duplicate component id "${comp.id}"`);
    }
    byId.set(comp.id, comp);
  }

  if (!byId.has('root')) {
    throw new Error('Component tree must include a root component with id "root"');
  }

  const parentsOf = new Map<string, A2uiComponent[]>();
  const templateRoots: string[] = [];

  for (const comp of components) {
    const edges = getChildEdges(comp);
    for (const edge of edges) {
      if (!byId.has(edge.childId)) {
        throw new Error(
          `Component "${comp.id}" (${comp.component}) references missing child "${edge.childId}"`,
        );
      }
      const list = parentsOf.get(edge.childId);
      if (list) {
        list.push(comp);
      } else {
        parentsOf.set(edge.childId, [comp]);
      }
      if (edge.isTemplateRoot) {
        templateRoots.push(edge.childId);
      }
    }
  }

  for (const comp of components) {
    if (comp.weight !== undefined) {
      if (comp.id === 'root') {
        throw new Error('Component "root" cannot have "weight" (parent is Surface)');
      }
      const parents = parentsOf.get(comp.id) ?? [];
      if (parents.length === 0) {
        throw new Error(`Component "${comp.id}" has "weight" without a Row or Column parent`);
      }
      for (const parent of parents) {
        if (parent.component !== 'Row' && parent.component !== 'Column') {
          throw new Error(
            `Component "${comp.id}" has "weight" under "${parent.id}" (${parent.component}); "weight" is only allowed on direct children of Row or Column`,
          );
        }
      }
    }
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();

  const dfs = (id: string): void => {
    if (visiting.has(id)) {
      throw new Error(`Cycle detected in component tree at "${id}"`);
    }
    if (visited.has(id)) {
      return;
    }
    visiting.add(id);
    const comp = byId.get(id);
    if (comp) {
      for (const edge of getChildEdges(comp)) {
        dfs(edge.childId);
      }
    }
    visiting.delete(id);
    visited.add(id);
  };

  dfs('root');

  for (const comp of components) {
    if (!visited.has(comp.id)) {
      throw new Error(`Orphan component "${comp.id}" is not reachable from "root"`);
    }
  }

  const templateSubtreeIds = new Set<string>();
  const collectTemplateSubtree = (id: string): void => {
    if (templateSubtreeIds.has(id)) return;
    templateSubtreeIds.add(id);
    const comp = byId.get(id);
    if (comp) {
      for (const edge of getChildEdges(comp)) {
        collectTemplateSubtree(edge.childId);
      }
    }
  };
  for (const tmplId of templateRoots) {
    collectTemplateSubtree(tmplId);
  }

  for (const comp of components) {
    if (!templateSubtreeIds.has(comp.id) && containsIndexCall(comp)) {
      throw new Error(
        `Component "${comp.id}" uses "@index" outside of a ChildList template subtree`,
      );
    }
  }
}

function parseSingleA2uiMessage(raw: unknown): z.ZodSafeParseResult<unknown> {
  if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
    const rec = raw as Record<string, unknown>;
    const hasCreate = Object.prototype.hasOwnProperty.call(rec, 'createSurface');
    const hasUpdateComp = Object.prototype.hasOwnProperty.call(rec, 'updateComponents');
    const hasUpdateData = Object.prototype.hasOwnProperty.call(rec, 'updateDataModel');
    const opCount = Number(hasCreate) + Number(hasUpdateComp) + Number(hasUpdateData);
    if (opCount === 1) {
      if (hasCreate) return CreateSurfaceMessageSchema.safeParse(raw);
      if (hasUpdateComp) return UpdateComponentsMessageSchema.safeParse(raw);
      return UpdateDataModelMessageSchema.safeParse(raw);
    }
  }
  return A2uiMessageSchema.safeParse(raw);
}

export function validateA2uiPayload(messages: unknown): A2uiMessage[] {
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new Error('A2UI payload must be a non-empty array of A2UI messages');
  }

  const parsedMessages: A2uiMessage[] = [];
  const surfaces = new Map<string, { hasComponents: boolean }>();

  for (let i = 0; i < messages.length; i++) {
    const result = parseSingleA2uiMessage(messages[i]);
    if (!result.success) {
      const detail = result.error.issues
        .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
        .join('; ');
      throw new Error(`Invalid A2UI message at index ${i}: ${detail}`);
    }

    const msg = result.data as A2uiMessage;

    if ('createSurface' in msg) {
      const { surfaceId, components } = msg.createSurface;
      if (surfaces.has(surfaceId)) {
        throw new Error(`Duplicate createSurface for surfaceId "${surfaceId}"`);
      }
      if (components !== undefined) {
        validateComponentGraph(components);
        surfaces.set(surfaceId, { hasComponents: true });
      } else {
        surfaces.set(surfaceId, { hasComponents: false });
      }
    } else if ('updateComponents' in msg) {
      const { surfaceId, components } = msg.updateComponents;
      const surface = surfaces.get(surfaceId);
      if (!surface) {
        throw new Error(
          `updateComponents at index ${i} references unknown surfaceId "${surfaceId}" before createSurface`,
        );
      }
      validateComponentGraph(components);
      surface.hasComponents = true;
    } else if ('updateDataModel' in msg) {
      const { surfaceId } = msg.updateDataModel;
      if (!surfaces.has(surfaceId)) {
        throw new Error(
          `updateDataModel at index ${i} references unknown surfaceId "${surfaceId}" before createSurface`,
        );
      }
    }

    parsedMessages.push(msg);
  }

  if (surfaces.size === 0) {
    throw new Error('A2UI payload must include at least one createSurface message');
  }

  for (const [surfaceId, state] of surfaces.entries()) {
    if (!state.hasComponents) {
      throw new Error(`Surface "${surfaceId}" has no components defined`);
    }
  }

  return parsedMessages;
}

export function safeValidateA2uiPayload(
  messages: unknown,
): { success: true; data: A2uiMessage[] } | { success: false; error: string } {
  try {
    const data = validateA2uiPayload(messages);
    return { success: true, data };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function buildA2uiEmbeddedResource(
  workflow: A2uiWorkflowSlug,
  surfaceId: string,
  messages: A2uiMessage[],
): A2uiEmbeddedResource {
  const sidResult = SurfaceIdSchema.safeParse(surfaceId);
  if (!sidResult.success) {
    throw new Error(`Invalid surfaceId "${surfaceId}" for A2UI resource URI`);
  }
  const validated = validateA2uiPayload(messages);
  const hasMatchingSurface = validated.some(
    (msg) => 'createSurface' in msg && msg.createSurface.surfaceId === surfaceId,
  );
  if (!hasMatchingSurface) {
    throw new Error(`A2UI messages do not contain createSurface matching surfaceId "${surfaceId}"`);
  }
  return {
    type: 'resource',
    resource: {
      uri: `a2ui://houjin-bangou/${workflow}/${surfaceId}`,
      mimeType: A2UI_MIME_TYPE,
      text: JSON.stringify(validated),
    },
    annotations: {
      audience: ['user'],
    },
  };
}
