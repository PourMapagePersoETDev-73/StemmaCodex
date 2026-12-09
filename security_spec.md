# StemmaCodex Firestore Security Specification

## Data Invariants
1. Every document lives under `/users/{userId}/projects/{projectId}` and belongs strictly to `userId == request.auth.uid` with a verified email (`request.auth.token.email_verified == true`).
2. Every subcollection document (`pages`, `pageImages`, `persons`, `edges`, `recomposedTrees`) must reference an existing parent project (`existsAfter(...)` / `getAfter(...)`) owned by the same `userId` and must keep `ownerId` and `projectId` immutable after creation.
3. All document IDs (`userId`, `projectId`, `pageId`, `imageId`, `personId`, `edgeId`, `treeId`) must match `^[a-zA-Z0-9_\-]+$` and be at most 128 characters.
4. Every string field enforces strict `.size()` upper bounds, including `dataUrl` capped at 850,000 characters inside `pageImages` so no document can exceed Firestore's 1 MiB limit.
5. Every `update` rule validates the entire incoming document via `isValid<Entity>(incoming())` AND restricts modified keys via `incoming().diff(existing()).affectedKeys().hasOnly(...)` per action, preserving immutable `ownerId`, `projectId`, and `createdAt` while requiring `updatedAt == request.time`.

## The Dirty Dozen Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. **Unauthenticated read/write**: `auth = null` attempting `get` or `create` on `/users/u1/projects/default` -> denied.
2. **Unverified email**: `auth = { uid: 'u1', token: { email_verified: false } }` attempting `create` on `/users/u1/projects/default` -> denied.
3. **Cross-user read/list**: `auth = { uid: 'u2', token: { email_verified: true } }` attempting `get` or `list` on `/users/u1/projects/default/pages` -> denied.
4. **Owner spoofing on create**: `u1` creating `/users/u1/projects/default` with `ownerId: 'u2'` -> denied.
5. **Shadow / ghost field injection**: `u1` creating or updating `/users/u1/projects/default/pages/page-1` with extra key `isAdminOverride: true` -> denied by `keys().hasOnly(...)` and `affectedKeys().hasOnly(...)`.
6. **Oversized ID poisoning**: `u1` targeting `/users/u1/projects/default/pages/${'a'.repeat(300)}` -> denied by `isValidId(pageId)`.
7. **Path traversal / invalid ID characters**: `u1` creating `/users/u1/projects/default/persons/bad.id$1` -> denied by `isValidId(personId)`.
8. **Client timestamp forgery**: `u1` creating a `BookPage` with `createdAt` or `updatedAt` set to a past client timestamp instead of `request.time` -> denied.
9. **Immutable field tampering on update**: `u1` updating a `PersonNode` and changing `createdAt`, `ownerId`, or `projectId` -> denied.
10. **Oversized base64 DoW payload**: `u1` writing a `PageImageDoc` with `dataUrl.size() > 850000` -> denied.
11. **Invalid enum poisoning**: `u1` writing a `GenealogyEdge` with `type: 'arbitrary_type'` or `BookPage` with `status: 'admin_approved'` -> denied.
12. **Orphaned subcollection write**: `u1` writing to `/users/u1/projects/nonexistent/persons/p1` without the parent project existing -> denied by `getAfter(...)`.
