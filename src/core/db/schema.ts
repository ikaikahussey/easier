import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Tenancy model: the organization is the tenant. Every table holding client data
 * carries org_id, and composite foreign keys force each child row's org_id to match
 * its engagement's. Row-level security policies live in drizzle/0001_tenant_isolation.sql.
 * Columns ending in _enc hold ciphertext sealed with the org's data key.
 */

export interface Filing {
  submissionId: string;
  filedOn: string;
  acknowledgedOn?: string;
  result?: "accepted" | "rejected";
  rejectionNote?: string;
}

export interface Invoice {
  amountCents: number;
  issuedOn: string;
  paidOn?: string;
  reference?: string;
}

const id = () => uuid("id").primaryKey().default(sql`gen_random_uuid()`);
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  name: text("name"),
  role: text("role", { enum: ["client", "reviewer", "admin"] }).notNull().default("client"),
  credentials: text("credentials"),
  /** Reviewer credential, e.g. "EA" or "CPA"; must match a product's reviewerCredentials to approve it. */
  credentialType: text("credential_type"),
  credentialNumber: text("credential_number"),
  /** Issuing state for a CPA license; "IRS" for an enrolled agent. */
  credentialJurisdiction: text("credential_jurisdiction"),
  ptin: text("ptin"),
  efin: text("efin"),
  credentialSubmittedAt: timestamp("credential_submitted_at", { withTimezone: true }),
  /** Set by an admin after checking the credential against the issuing body. Cleared when the credential changes. */
  credentialVerifiedAt: timestamp("credential_verified_at", { withTimezone: true }),
  credentialVerifiedBy: uuid("credential_verified_by").references((): AnyPgColumn => users.id),
  /** scrypt hash of the sign-in password; null until the user sets one. System access only. */
  passwordHash: text("password_hash"),
  passwordSetAt: timestamp("password_set_at", { withTimezone: true }),
  /** Set when the user first follows an emailed link; null for a self-registered account that has not yet. */
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  /** Site terms and privacy policy acceptance: versions, hash of the text shown, and when. */
  termsVersion: text("terms_version"),
  termsHash: text("terms_hash"),
  termsAcceptedAt: timestamp("terms_accepted_at", { withTimezone: true }),
  createdAt: createdAt(),
});

export const loginTokens = pgTable("login_tokens", {
  tokenHash: text("token_hash").primaryKey(),
  email: text("email").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: createdAt(),
});

/** Password sign-in attempts, for lockout. System access only. */
export const loginAttempts = pgTable("login_attempts", {
  id: id(),
  email: text("email").notNull(),
  succeeded: boolean("succeeded").notNull().default(false),
  createdAt: createdAt(),
});

/** Abuse throttle: one row per counted request, keyed by purpose and a hash of the network address. System access only. */
export const throttleEvents = pgTable("throttle_events", {
  id: id(),
  key: text("key").notNull(),
  createdAt: createdAt(),
});

/** Launch waitlist. System access only: the restricted app role has no grant on this table. */
export const waitlist = pgTable("waitlist", {
  email: text("email").primaryKey(),
  kind: text("kind", { enum: ["nonprofit", "small_business", "aviation", "other"] }).notNull().default("other"),
  createdAt: createdAt(),
});

export const organizations = pgTable("organizations", {
  id: id(),
  name: text("name").notNull(),
  ein: text("ein"),
  /** Public profile (city, state, website, subsection) — not client-confidential. */
  profile: jsonb("profile").notNull().default({}),
  /** Prior-year figures from public filings. */
  publicFilings: jsonb("public_filings").notNull().default([]),
  createdAt: createdAt(),
});

export const orgKeys = pgTable("org_keys", {
  orgId: uuid("org_id")
    .primaryKey()
    .references(() => organizations.id),
  wrappedKey: text("wrapped_key").notNull(),
  createdAt: createdAt(),
});

export const memberships = pgTable(
  "memberships",
  {
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    role: text("role", { enum: ["owner", "member"] }).notNull().default("member"),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.userId] }), index("memberships_user_idx").on(t.userId)],
);

export const engagements = pgTable(
  "engagements",
  {
    id: id(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id),
    product: text("product").notNull(),
    period: text("period").notNull(),
    status: text("status").notNull(),
    intakeEnc: text("intake_enc").notNull(),
    /** Price is not client-confidential and is needed for queue views. */
    quote: jsonb("quote").notNull(),
    dueDate: text("due_date"),
    extendedDueDate: text("extended_due_date"),
    assignedReviewerId: uuid("assigned_reviewer_id").references(() => users.id),
    errorCount: integer("error_count").notNull().default(0),
    warningCount: integer("warning_count").notNull().default(0),
    /** Active reviewer time in seconds, accumulated from the review timer and manual entries. */
    reviewSeconds: integer("review_seconds").notNull().default(0),
    /** Set while the review timer is running. */
    reviewStartedAt: timestamp("review_started_at", { withTimezone: true }),
    /** E-file record after delivery: submission ID and IRS acknowledgement. */
    filing: jsonb("filing").$type<Filing>(),
    /** Manual invoice record (pilot); no payment processor yet. */
    invoice: jsonb("invoice").$type<Invoice>(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("engagements_id_org").on(t.id, t.orgId),
    unique("engagements_org_product_period").on(t.orgId, t.product, t.period),
    index("engagements_status_idx").on(t.status),
  ],
);

/** Child rows reference (engagement_id, org_id) so they can never point across tenants. */
const engagementChild = <T extends { engagementId: any; orgId: any }>(t: T, name: string) =>
  foreignKey({ name, columns: [t.engagementId, t.orgId], foreignColumns: [engagements.id, engagements.orgId] });

export const documents = pgTable(
  "documents",
  {
    id: id(),
    orgId: uuid("org_id").notNull(),
    engagementId: uuid("engagement_id").notNull(),
    kind: text("kind").notNull(),
    filename: text("filename").notNull(),
    size: integer("size").notNull(),
    sha256: text("sha256").notNull(),
    contentEnc: text("content_enc").notNull(),
    parsedEnc: text("parsed_enc").notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [engagementChild(t, "documents_engagement_fk"), index("documents_engagement_idx").on(t.engagementId)],
);

export const drafts = pgTable(
  "drafts",
  {
    id: id(),
    orgId: uuid("org_id").notNull(),
    engagementId: uuid("engagement_id").notNull(),
    version: integer("version").notNull(),
    snapshotEnc: text("snapshot_enc").notNull(),
    overridesEnc: text("overrides_enc").notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [engagementChild(t, "drafts_engagement_fk"), unique("drafts_engagement_version").on(t.engagementId, t.version)],
);

/** Append-only audit trail, including every staff read of client data. */
export const events = pgTable(
  "events",
  {
    id: id(),
    orgId: uuid("org_id").notNull(),
    engagementId: uuid("engagement_id").notNull(),
    actorId: uuid("actor_id").references(() => users.id),
    type: text("type").notNull(),
    payloadEnc: text("payload_enc"),
    createdAt: createdAt(),
  },
  (t) => [engagementChild(t, "events_engagement_fk"), index("events_engagement_idx").on(t.engagementId)],
);

// ── Part 120 Compliance Desk ─────────────────────────────────────────────────
// An ongoing compliance program rather than an engagement. Members of the employer's
// organization are the only readers and writers: row-level security gives staff no access,
// because a service agent may not act as the employer's representative and test records
// are confidential under 49 CFR part 40. See drizzle/0007_part120.sql.

export const p120Programs = pgTable("p120_programs", {
  orgId: uuid("org_id")
    .primaryKey()
    .references(() => organizations.id),
  operation: text("operation").notNull(),
  registrationKind: text("registration_kind").notNull(),
  registrationRef: text("registration_ref").notNull(),
  /** The designated employer representative: always a member of the organization. */
  derUserId: uuid("der_user_id")
    .notNull()
    .references(() => users.id),
  timeZone: text("time_zone").notNull(),
  misNotified: boolean("mis_notified").notNull().default(false),
  /** The terms text the employer accepted (see src/programs/part-120/terms.ts). */
  termsVersion: text("terms_version"),
  termsHash: text("terms_hash"),
  termsSigner: text("terms_signer"),
  termsAcceptedAt: timestamp("terms_accepted_at", { withTimezone: true }),
  termsAcceptedBy: uuid("terms_accepted_by").references(() => users.id),
  createdAt: createdAt(),
});

/** One sealed row per person, test, draw, event, contractor, or filing. */
export const p120Records = pgTable(
  "p120_records",
  {
    id: id(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => p120Programs.orgId),
    kind: text("kind").notNull(),
    dataEnc: text("data_enc").notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("p120_records_org_kind_idx").on(t.orgId, t.kind)],
);

/** Append-only log of every change to the program. */
export const p120Log = pgTable(
  "p120_log",
  {
    id: id(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => p120Programs.orgId),
    actorId: uuid("actor_id").references(() => users.id),
    type: text("type").notNull(),
    payloadEnc: text("payload_enc"),
    createdAt: createdAt(),
  },
  (t) => [index("p120_log_org_idx").on(t.orgId, t.createdAt)],
);

// ── Easier Stack (Comms, Pay, Data) ──────────────────────────────────────────
// System access only (no grant to easier_app); every query is scoped by projectId.

const micros = (name: string) => bigint(name, { mode: "number" }).notNull().default(0);

export const stackProjects = pgTable("stack_projects", {
  id: id(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  ownerUserId: uuid("owner_user_id")
    .notNull()
    .references(() => users.id),
  /** Comms spending stops here each calendar month (UTC). */
  monthlyCapCents: integer("monthly_cap_cents").notNull().default(2500),
  timeZone: text("time_zone").notNull().default("Pacific/Honolulu"),
  /** The project's texting number, E.164. Must be on the Stack carrier account. */
  smsFrom: text("sms_from"),
  /** The project's sender, e.g. "Cafe <orders@example.com>". The domain must be verified with the Stack sender. */
  emailFrom: text("email_from"),
  /** Printed in the footer of every email broadcast (CAN-SPAM). */
  postalAddress: text("postal_address"),
  /** Receives a POST when a checkout is paid or expires. The app confirms by fetching the checkout. */
  webhookUrl: text("webhook_url"),
  /** The project's own Stripe account (acct_...). Null: charges run on the Stack Stripe account. */
  stripeAccount: text("stripe_account"),
  createdAt: createdAt(),
});

export const stackKeys = pgTable("stack_keys", {
  id: id(),
  projectId: uuid("project_id")
    .notNull()
    .references(() => stackProjects.id),
  keyHash: text("key_hash").notNull().unique(),
  hint: text("hint").notNull(),
  createdBy: uuid("created_by")
    .notNull()
    .references(() => users.id),
  createdAt: createdAt(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
});

export const stackTemplates = pgTable(
  "stack_templates",
  {
    id: id(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => stackProjects.id),
    name: text("name").notNull(),
    channel: text("channel", { enum: ["sms", "email"] }).notNull(),
    subject: text("subject"),
    body: text("body").notNull(),
    status: text("status", { enum: ["pending", "approved", "rejected"] }).notNull().default("pending"),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("stack_templates_project_name").on(t.projectId, t.name)],
);

export const stackBatches = pgTable(
  "stack_batches",
  {
    id: id(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => stackProjects.id),
    kind: text("kind", { enum: ["single", "broadcast"] }).notNull(),
    channel: text("channel", { enum: ["sms", "email"] }).notNull(),
    label: text("label").notNull(),
    status: text("status", { enum: ["pending", "approved", "rejected", "expired"] }).notNull().default("pending"),
    idempotencyKey: text("idempotency_key"),
    total: integer("total").notNull().default(0),
    costMicros: micros("cost_micros"),
    /** Sealed { subject, body } of the first message, shown to the approver. */
    sampleEnc: text("sample_enc").notNull(),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [unique("stack_batches_project_idem").on(t.projectId, t.idempotencyKey), index("stack_batches_status_idx").on(t.status, t.createdAt)],
);

export const stackMessages = pgTable(
  "stack_messages",
  {
    id: id(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => stackProjects.id),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => stackBatches.id),
    channel: text("channel", { enum: ["sms", "email"] }).notNull(),
    toHash: text("to_hash").notNull(),
    /** Sealed { to, subject, body }. */
    payloadEnc: text("payload_enc").notNull(),
    status: text("status", { enum: ["pending", "queued", "sending", "sent", "failed", "held", "suppressed", "rejected"] })
      .notNull()
      .default("pending"),
    segments: integer("segments").notNull().default(1),
    costMicros: micros("cost_micros"),
    providerId: text("provider_id"),
    error: text("error"),
    createdAt: createdAt(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [index("stack_messages_batch_idx").on(t.batchId), index("stack_messages_status_idx").on(t.status, t.createdAt)],
);

export const stackSuppressions = pgTable(
  "stack_suppressions",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => stackProjects.id),
    channel: text("channel", { enum: ["sms", "email"] }).notNull(),
    addressHash: text("address_hash").notNull(),
    reason: text("reason").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ name: "stack_suppressions_pk", columns: [t.projectId, t.channel, t.addressHash] })],
);

export const stackUsage = pgTable(
  "stack_usage",
  {
    id: id(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => stackProjects.id),
    kind: text("kind", { enum: ["email", "sms", "pay_fee"] }).notNull(),
    quantity: integer("quantity").notNull(),
    costMicros: bigint("cost_micros", { mode: "number" }).notNull(),
    ref: text("ref"),
    createdAt: createdAt(),
  },
  (t) => [index("stack_usage_project_created").on(t.projectId, t.createdAt)],
);

export const stackCheckouts = pgTable(
  "stack_checkouts",
  {
    id: id(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => stackProjects.id),
    /** The app's own id for the purchase; one checkout per reference. */
    reference: text("reference").notNull(),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull().default("usd"),
    status: text("status", { enum: ["open", "paid", "expired"] }).notNull().default("open"),
    stripeSessionId: text("stripe_session_id").unique(),
    url: text("url"),
    metadata: jsonb("metadata").$type<Record<string, string>>().notNull().default({}),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
  },
  (t) => [unique("stack_checkouts_project_reference").on(t.projectId, t.reference)],
);

export const stackDatabases = pgTable("stack_databases", {
  projectId: uuid("project_id")
    .primaryKey()
    .references(() => stackProjects.id),
  neonProjectId: text("neon_project_id").notNull(),
  /** Sealed connection string. */
  uriEnc: text("uri_enc").notNull(),
  createdAt: createdAt(),
});
