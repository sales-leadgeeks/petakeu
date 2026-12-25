/**
 * The shape of JSON answers: keys, types, null or not. The server test records
 * those of the real API; the web test holds the mocks to them.
 *
 * A shape is { types, items?, keys?, values? }: `items` of a list, `keys` of an
 * object (with `optional` where a key was not always there), `values` of an
 * object whose keys are data, such as months. The type `any` is not compared.
 */

const FORMATS = [
  ["datetime", /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/],
  ["date", /^\d{4}-\d{2}-\d{2}$/],
  ["period", /^\d{4}-(0[1-9]|1[0-2])$/]
];
/** Months, UUIDs and codes are data. Names of fields never look like that. */
const DATA_KEY = /^(\d{4}-\d{2}|[0-9a-f]{8}-[0-9a-f-]{27}|\d+)$/;

export function shapeOf(value) {
  if (value === null || value === undefined) return { types: ["null"] };
  if (Array.isArray(value)) return { types: ["list"], ...(value.length > 0 ? { items: value.map(shapeOf).reduce(merge) } : {}) };
  if (typeof value === "object") {
    const entries = Object.entries(value).filter(([, field]) => field !== undefined);
    if (entries.length > 0 && entries.every(([key]) => DATA_KEY.test(key))) return { types: ["map"], values: entries.map(([, field]) => shapeOf(field)).reduce(merge) };
    return { types: ["object"], keys: Object.fromEntries(entries.map(([key, field]) => [key, shapeOf(field)])) };
  }
  if (typeof value === "string") return { types: [FORMATS.find(([, pattern]) => pattern.test(value))?.[0] ?? "string"] };
  return { types: [typeof value] };
}

/** What either of two answers may look like. */
export function merge(left, right) {
  const merged = { types: [...new Set([...left.types, ...right.types])].sort() };
  for (const part of ["items", "values"]) {
    if (left[part] || right[part]) merged[part] = left[part] && right[part] ? merge(left[part], right[part]) : (left[part] ?? right[part]);
  }
  if (left.keys || right.keys) {
    merged.keys = {};
    for (const key of [...new Set([...Object.keys(left.keys ?? {}), ...Object.keys(right.keys ?? {})])].sort()) {
      const [a, b] = [left.keys?.[key], right.keys?.[key]];
      const field = a && b ? merge(a, b) : { ...(a ?? b) };
      // Missing in one of two objects, not only because the other answer was no object.
      if (a?.optional || b?.optional || (left.keys && right.keys && !(a && b))) field.optional = true;
      merged.keys[key] = field;
    }
  }
  return merged;
}

/** Lists that were always empty, so that nothing is known about what belongs in them. */
export function neverFilled(shape, path = "") {
  return [
    ...(shape.types.includes("list") && !shape.items ? [`${path}[]`] : []),
    ...(shape.items ? neverFilled(shape.items, `${path}[]`) : []),
    ...(shape.values ? neverFilled(shape.values, `${path}{}`) : []),
    ...Object.entries(shape.keys ?? {}).flatMap(([key, field]) => neverFilled(field, `${path}.${key}`))
  ];
}

/** What `actual` has or lacks that `real` does not allow. */
export function differences(actual, real, path = "") {
  if (real.types.includes("any")) return [];
  const where = path || "answer";
  const allowed = new Set(real.types);
  if (allowed.has("string")) for (const [format] of FORMATS) allowed.add(format);
  const wrong = actual.types.filter((type) => !allowed.has(type) && !(type === "object" && allowed.has("map")));
  const found = wrong.length > 0 ? [`${where} is ${wrong.join(" or ")}, not ${real.types.join(" or ")}`] : [];
  if (actual.items && real.items) found.push(...differences(actual.items, real.items, `${path}[]`));
  if (actual.values && real.values) found.push(...differences(actual.values, real.values, `${path}{}`));
  // Data keys of the mocks need not look like those of the server.
  if (actual.keys && real.values && !real.keys) found.push(...Object.entries(actual.keys).flatMap(([key, field]) => differences(field, real.values, `${path}.${key}`)));
  if (actual.keys && real.keys) {
    for (const [key, field] of Object.entries(actual.keys)) {
      if (real.keys[key]) found.push(...differences(field, real.keys[key], `${path}.${key}`));
      else found.push(`${path}.${key} does not exist`);
    }
    for (const [key, field] of Object.entries(real.keys)) if (!field.optional && (!actual.keys[key] || actual.keys[key].optional)) found.push(`${path}.${key} is missing`);
  }
  return found;
}

/** For a file that people can read: `"string|null"`, with `?` at the end where a key was not always there. */
export function pack(shape) {
  const is = `${shape.types.join("|")}${shape.optional ? "?" : ""}`;
  if (!shape.items && !shape.values && !shape.keys && !shape.types.includes("list")) return is;
  return {
    is,
    ...(shape.items ? { items: pack(shape.items) } : {}),
    ...(shape.values ? { values: pack(shape.values) } : {}),
    ...(shape.keys ? { keys: Object.fromEntries(Object.entries(shape.keys).map(([key, field]) => [key, pack(field)])) } : {})
  };
}

export function unpack(packed) {
  const { is, items, values, keys } = typeof packed === "string" ? { is: packed } : packed;
  return {
    types: is.replace(/\?$/, "").split("|"),
    ...(is.endsWith("?") ? { optional: true } : {}),
    ...(items ? { items: unpack(items) } : {}),
    ...(values ? { values: unpack(values) } : {}),
    ...(keys ? { keys: Object.fromEntries(Object.entries(keys).map(([key, field]) => [key, unpack(field)])) } : {})
  };
}
