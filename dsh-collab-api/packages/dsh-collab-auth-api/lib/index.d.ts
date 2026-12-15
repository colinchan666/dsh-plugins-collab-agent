/**
 * Host authorization Remote: the human-facing pair list and the two
 * user-only mutations. Transport is generated Typert Remote, so the UI never
 * needs a control Session or a slash command.
 */
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import type { Context } from '@deepseek-ai/cordis';
import type { AuthSnapshot, CollabAdminFace } from './types.js';
export type * from './types.js';
/** Host service backing the generated `ctx.remote.collabAuth` namespace. */
export declare class CollabAuthService extends TypertRemoteService {
    /** Required Host services: the collaborator admin face and Typert registration. */
    static inject: string[];
    /**
     * Bind the service to the generated namespace.
     * @param ctx - owning Host Context.
     */
    constructor(ctx: Context);
    /**
     * Preserve the management surface's owner-only policy. The generated
     * resource readers still describe the sessions each call touches; a future
     * non-owner grant cannot bypass this check accidentally.
     */
    private assertOwner;
    /**
     * Resolve the collaborator admin face at call time so a later Host reload
     * can replace it without re-mounting this Remote service.
     * @returns the live admin face.
     */
    private admin;
    /**
     * Read entirely authorized pairs and one-sided pending grants.
     * @returns the current authorization snapshot.
     */
    list(): AuthSnapshot;
    /**
     * Authorize both directions of a pair.
     * @param a - first Session id.
     * @param b - second Session id.
     * @returns the resulting authorization snapshot.
     */
    authorize(a: string, b: string): AuthSnapshot;
    /**
     * Revoke both directions of a pair.
     * @param a - first Session id.
     * @param b - second Session id.
     * @returns the resulting authorization snapshot.
     */
    revoke(a: string, b: string): AuthSnapshot;
    /**
     * Read the supervisor board.
     * @param sessionId - collaboration Session id.
     * @returns JSON board snapshot.
     */
    board(sessionId: string): string;
    link(sessionId: string, worker: string, payloadJson: string): string;
    unlink(sessionId: string, worker: string): string;
    pin(sessionId: string, worker: string): string;
    live(sessionId: string, worker: string): string;
    baseGet(sessionId: string): string;
    baseSet(sessionId: string, value: string): string;
    /**
     * Read or mutate a supervisor management surface without a slash command.
     * @param sessionId - collaboration Session id.
     * @param operation - board, baseGet, baseSet, link, unlink, pin, or live.
     * @param argsJson - JSON operation payload.
     * @returns JSON operation result.
     */
    panel(sessionId: string, operation: string, argsJson: string): Promise<string>;
}
/**
 * Mount the generated Host service.
 * @param ctx - owning Host Context.
 */
export declare function apply(ctx: Context): void;
declare module '@deepseek-ai/cordis' {
    interface Context {
        /** Collaboration authorization service exposed by the collab plugin. */
        collabAdmin: CollabAdminFace;
        /** Generated Remote service backing the authorization page. */
        collabAuth: CollabAuthService;
    }
}
