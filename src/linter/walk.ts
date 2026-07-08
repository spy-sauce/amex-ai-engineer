export const HTTP_METHODS = ["get", "post", "put", "patch", "delete", "head", "options"] as const;
export const MUTATING = new Set(["post", "put", "patch", "delete"]);

export interface OpRef { path: string; method: string; op: any }

export function operations(spec: any): OpRef[] {
  const out: OpRef[] = [];
  for (const [path, item] of Object.entries<any>(spec?.paths ?? {})) {
    for (const method of HTTP_METHODS) {
      if (item?.[method]) out.push({ path, method, op: item[method] });
    }
  }
  return out;
}

/** All named properties across components.schemas: [schemaName, propName, propObj] */
export function schemaProperties(spec: any): [string, string, any][] {
  const out: [string, string, any][] = [];
  for (const [name, schema] of Object.entries<any>(spec?.components?.schemas ?? {})) {
    for (const [prop, obj] of Object.entries<any>(schema?.properties ?? {})) {
      out.push([name, prop, obj]);
    }
  }
  return out;
}
