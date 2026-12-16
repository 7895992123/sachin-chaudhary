# Security Specification — Sure 60 Gurukul Attendance

## 1. Data Invariants
1. **Verified Ownership**: Every `Student` and `AttendanceRecord` document must be owned by a verified authenticated user (`ownerId == request.auth.uid`, `email_verified == true`), with bootstrapped admin override (`sachinchaudhary8888@gmail.com`).
2. **Relational Attendance Integrity**: An `AttendanceRecord` cannot be created unless the referenced `/students/{studentId}` exists and belongs to the same `ownerId`.
3. **Immutable Audit Fields**: `ownerId` and `createdAt`/`markedAt` cannot be modified after creation. `studentId` and `dateKey` on `AttendanceRecord` are immutable after creation.
4. **Temporal Integrity**: `createdAt`, `markedAt`, and `updatedAt` must strictly equal `request.time`.
5. **Bounded Payloads**: All strings, IDs, `photoDataUrl` (<= 85KB JPEG/PNG/WebP data URL), and `faceDescriptor` (strictly 128 numbers) are strictly validated in length, format, and type.
6. **Zero Privilege Escalation**: `/admins/{adminId}` is read-only for the owning UID or existing admin and cannot be written from client SDKs.

## 2. The "Dirty Dozen" Attack Payloads
1. **Unauthenticated Student Read**: Anonymous client attempts `get` or `list` on `/students`. -> Expect `PERMISSION_DENIED`.
2. **Unverified Email Spoofing**: Authenticated user with `email: 'sachinchaudhary8888@gmail.com'` and `email_verified: false` attempts read/write. -> Expect `PERMISSION_DENIED`.
3. **Cross-Tenant List Scraping**: User B queries `/students` without `ownerId == userB.uid` filter. -> Expect `PERMISSION_DENIED`.
4. **Identity Spoofing on Create**: User A creates `/students/s1` with `ownerId: 'userB'`. -> Expect `PERMISSION_DENIED`.
5. **Shadow / Ghost Field Injection**: User A creates `/students/s1` with an extra field `isAdmin: true` or `verified: true`. -> Expect `PERMISSION_DENIED`.
6. **ID Poisoning**: User A writes to `/students/../../admins/userA` or a 200-character invalid ID. -> Expect `PERMISSION_DENIED`.
7. **Descriptor Shape Tampering**: User A submits `faceDescriptor` with 3 elements or strings instead of 128 numbers. -> Expect `PERMISSION_DENIED`.
8. **Payload Bloat (Denial of Wallet)**: User A submits a 500KB `photoDataUrl` or 10KB `fullName`. -> Expect `PERMISSION_DENIED`.
9. **Client Timestamp Forgery**: User A submits `createdAt: Timestamp(2020-01-01)` instead of `serverTimestamp()`. -> Expect `PERMISSION_DENIED`.
10. **Orphaned Attendance Record**: User A creates `/attendance/a1` referencing non-existent `studentId: 'ghost_student'`. -> Expect `PERMISSION_DENIED`.
11. **Cross-Tenant Attendance Link**: User A creates `/attendance/a1` referencing User B's `studentId`. -> Expect `PERMISSION_DENIED`.
12. **Admin Self-Promotion**: User A writes `{ role: 'admin' }` to `/admins/userA`. -> Expect `PERMISSION_DENIED`.
