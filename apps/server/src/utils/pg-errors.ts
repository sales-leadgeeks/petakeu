const codeOf = (error: unknown) => (error as { code?: unknown } | null)?.code;

/** The row clashes with a unique index. */
export const isUniqueViolation = (error: unknown): boolean => codeOf(error) === '23505';
/** The row names another one that does not exist. */
export const isForeignKeyViolation = (error: unknown): boolean => codeOf(error) === '23503';
