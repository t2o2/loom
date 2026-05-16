import { OrchestratorToolSchema } from "./tools.js";

export interface JsonProp {
  type?: string;
  description?: string;
  enum?: unknown[];
  items?: JsonProp;
  properties?: Record<string, JsonProp>;
  required?: string[];
  additionalProperties?: JsonProp;
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: JsonProp;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ZodAny = any;

function unwrap(schema: ZodAny): ZodAny {
  const tn = schema._def.typeName as string;
  if (tn === "ZodOptional" || tn === "ZodDefault") return unwrap(schema._def.innerType as ZodAny);
  return schema;
}

function isRequired(schema: ZodAny): boolean {
  const tn = schema._def.typeName as string;
  return tn !== "ZodOptional" && tn !== "ZodDefault";
}

function toJsonProp(schema: ZodAny): JsonProp {
  const description = schema._def.description as string | undefined;
  const inner = unwrap(schema);
  const tn = inner._def.typeName as string;
  const prop: JsonProp = {};
  if (description) prop.description = description;

  switch (tn) {
    case "ZodString":
      prop.type = "string";
      break;
    case "ZodNumber":
      prop.type = "number";
      break;
    case "ZodBoolean":
      prop.type = "boolean";
      break;
    case "ZodLiteral":
      prop.type = typeof (inner._def.value as unknown);
      break;
    case "ZodEnum":
      prop.type = "string";
      prop.enum = inner._def.values as unknown[];
      break;
    case "ZodArray":
      prop.type = "array";
      prop.items = toJsonProp(inner._def.type as ZodAny);
      break;
    case "ZodRecord":
      prop.type = "object";
      prop.additionalProperties = toJsonProp(inner._def.valueType as ZodAny);
      break;
    case "ZodObject": {
      prop.type = "object";
      const shape = (inner as ZodAny).shape as Record<string, ZodAny>;
      const props: Record<string, JsonProp> = {};
      const required: string[] = [];
      for (const [k, v] of Object.entries(shape)) {
        props[k] = toJsonProp(v);
        if (isRequired(v)) required.push(k);
      }
      prop.properties = props;
      if (required.length > 0) prop.required = required;
      break;
    }
    default:
      prop.type = "object";
  }

  return prop;
}

export function buildToolSchemas(): ToolDefinition[] {
  const options = (OrchestratorToolSchema as ZodAny)._def.options as ZodAny[];

  return options.map((option: ZodAny): ToolDefinition => {
    const shape = (option as ZodAny).shape as Record<string, ZodAny>;
    const toolName = shape["tool"]._def.value as string;
    const description = (option._def.description as string | undefined) ?? toolName;

    const properties: Record<string, JsonProp> = {};
    const required: string[] = [];

    for (const [k, v] of Object.entries(shape)) {
      if (k === "tool") continue;
      properties[k] = toJsonProp(v);
      if (isRequired(v)) required.push(k);
    }

    return {
      name: toolName,
      description,
      inputSchema: { type: "object", properties, ...(required.length > 0 ? { required } : {}) },
    };
  });
}
