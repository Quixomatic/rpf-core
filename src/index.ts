/**
 * @quixomatic/rpf-core: what the rpf CLI (@quixomatic/rpf), its MCP server (@quixomatic/rpf-mcp) and Forge share.
 * Runs on Node 24+ and Bun. Only Forge REST (and read-only Table API calls) ever reach the instance.
 */
export * from './errors.ts';
export * from './config.ts';
export * from './transport.ts';
export * from './auth.ts';
export * from './client.ts';
export * from './login.ts';
export * from './compat.ts';
export {
    configureWorkspace,
    formatFile,
    prettierVersion,
    REACT_PORTAL_STYLE,
    roots as workspaceRoots,
    type WorkspaceRoots,
} from './workspace/layout.ts';
export * from './profiles/store.ts';
export * from './profiles/profiles.ts';
export * from './format.ts';
