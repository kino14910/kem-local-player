/** Host surface needed to publish a service; a real Cordis context matches. */
export interface ServiceHost {
  provide(name: string, value: unknown): unknown;
  effect(setup: () => unknown): unknown;
  get?(name: string, strict?: boolean): unknown;
}

/** A service instance the hosting Fiber owns. */
export interface DisposableService {
  dispose(): void;
}

/**
 * Publish `service.api` under `name` on the current Fiber.
 *
 * `provide` is called first and the invalidation effect second: Cordis runs
 * disposers in reverse registration order, so the instance is invalidated
 * before the name disappears from the context. A dependent plugin can never
 * observe a live name backed by a dead instance.
 */
export function registerService(
  host: ServiceHost,
  name: string,
  service: DisposableService & { readonly api: unknown },
): void {
  if (host.get?.(name, false) !== undefined) {
    throw new Error(`Service "${name}" is already provided in this scope; refusing to register twice.`);
  }
  host.provide(name, service.api);
  host.effect(() => () => service.dispose());
}
