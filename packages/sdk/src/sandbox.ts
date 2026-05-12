/**
 * Sandbox subpath — re-exports the `Sandbox` interface plus all three
 * built-in implementations (direct-system, local-docker, daytona).
 * Power-users importing from here are typically composing a custom
 * sandbox or wiring a non-default execution model.
 */
export type * from '@zuno/sandbox/interface';
export * as directSystem from '@zuno/sandbox-direct-system';
export * as localDocker from '@zuno/sandbox-local-docker';
export * as daytona from '@zuno/sandbox-daytona';
