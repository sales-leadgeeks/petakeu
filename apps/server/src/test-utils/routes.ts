import { API_ROUTERS } from '../routes/v1';

interface RouterLayer {
  route?: { path: string; stack: Array<{ method?: string }> };
}

/** What Express really serves, such as `GET /uploads/:id`. */
export function servedRoutes(): string[] {
  return API_ROUTERS.flatMap(([prefix, router]) =>
    (router.stack as unknown as RouterLayer[]).flatMap(({ route }) => {
      if (!route) return [];
      const methods = new Set(route.stack.map((handler) => handler.method?.toUpperCase()).filter(Boolean));
      return [...methods].map((method) => `${method} ${`${prefix}${route.path}`.replace('//', '/')}`);
    }));
}
