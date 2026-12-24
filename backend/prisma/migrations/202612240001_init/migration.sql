-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "EntityStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "RoleName" AS ENUM ('SUPER_ADMIN', 'FACTORY_ADMIN', 'SUPERVISOR', 'SYSTEM_OPERATOR', 'WORKER');

-- CreateEnum
CREATE TYPE "AttendanceStatus" AS ENUM ('CHECKED_IN', 'CHECKED_OUT', 'ABSENT', 'EXCUSED');

-- CreateEnum
CREATE TYPE "CameraSourceType" AS ENUM ('WEBCAM', 'RTSP');

-- CreateEnum
CREATE TYPE "CameraStatus" AS ENUM ('ONLINE', 'OFFLINE', 'DEGRADED', 'DISABLED');

-- CreateEnum
CREATE TYPE "TrackingSessionStatus" AS ENUM ('ACTIVE', 'ENDED', 'ERROR');

-- CreateEnum
CREATE TYPE "IdentityStatus" AS ENUM ('VERIFIED', 'UNVERIFIED', 'AMBIGUOUS');

-- CreateEnum
CREATE TYPE "ActivityEventType" AS ENUM ('ASSEMBLY', 'MACHINE_OPERATION', 'QUALITY_INSPECTION', 'MATERIAL_HANDLING', 'WALKING', 'STATIONARY_WORK', 'POSSIBLE_INACTIVITY', 'UNKNOWN', 'REVIEW_REQUIRED');

-- CreateEnum
CREATE TYPE "TimerState" AS ENUM ('NOT_STARTED', 'ACTIVE', 'IDLE_PENDING', 'PAUSED_INACTIVE', 'ON_BREAK', 'REVIEW_REQUIRED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "IntervalType" AS ENUM ('ACTIVE', 'BREAK', 'PAUSED_INACTIVE');

-- CreateEnum
CREATE TYPE "TimerEventType" AS ENUM ('SESSION_STARTED', 'WORK_STARTED', 'IDLE_WARNING_RAISED', 'INACTIVITY_PAUSED', 'WORK_RESUMED', 'BREAK_STARTED', 'BREAK_ENDED', 'SESSION_COMPLETED', 'STATIONARY_CONFIRMED', 'MANUAL_OVERRIDE', 'MANUAL_CORRECTION', 'REVIEW_FLAGGED');

-- CreateEnum
CREATE TYPE "InactivityStatus" AS ENUM ('CANDIDATE', 'WARNING', 'VALIDATED_PAUSE', 'CONFIRMED_STATIONARY', 'DISMISSED', 'DISPUTED');

-- CreateEnum
CREATE TYPE "AlertType" AS ENUM ('POSSIBLE_INACTIVITY', 'TIMER_PAUSED', 'TIMER_RESUMED', 'IDENTITY_UNCERTAIN', 'CAMERA_OFFLINE', 'AI_SERVICE_OFFLINE', 'SYSTEM_FAULT', 'DISPUTE_SUBMITTED');

-- CreateEnum
CREATE TYPE "AlertSeverity" AS ENUM ('INFO', 'WARNING', 'CRITICAL');

-- CreateEnum
CREATE TYPE "AlertStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "OutboxStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- CreateTable
CREATE TABLE "factories" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "address" TEXT,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "status" "EntityStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "factories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "departments" (
    "id" UUID NOT NULL,
    "factory_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "status" "EntityStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "departments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workstations" (
    "id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "zone_config" JSONB,
    "status" "EntityStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "workstations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "full_name" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "status" "EntityStatus" NOT NULL DEFAULT 'ACTIVE',
    "mfa_enabled" BOOLEAN NOT NULL DEFAULT false,
    "mfa_secret_ref" TEXT,
    "must_change_password" BOOLEAN NOT NULL DEFAULT false,
    "last_login_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roles" (
    "id" UUID NOT NULL,
    "name" "RoleName" NOT NULL,
    "description" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permissions" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role_permissions" (
    "role_id" UUID NOT NULL,
    "permission_id" UUID NOT NULL,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("role_id","permission_id")
);

-- CreateTable
CREATE TABLE "user_roles" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "factory_id" UUID,
    "department_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refresh_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "family_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "replaced_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workers" (
    "id" UUID NOT NULL,
    "factory_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "workstation_id" UUID,
    "shift_id" UUID,
    "user_id" UUID,
    "employee_code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "EntityStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "workers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "worker_badges" (
    "id" UUID NOT NULL,
    "worker_id" UUID NOT NULL,
    "badge_hash" TEXT NOT NULL,
    "badge_uid" TEXT NOT NULL,
    "issued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "worker_badges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activity_policies" (
    "id" UUID NOT NULL,
    "factory_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sampling_window_seconds" INTEGER NOT NULL DEFAULT 3,
    "stationary_candidate_sec" INTEGER NOT NULL DEFAULT 10,
    "warning_period_seconds" INTEGER NOT NULL DEFAULT 5,
    "inactivity_validation_sec" INTEGER NOT NULL DEFAULT 15,
    "resume_validation_seconds" INTEGER NOT NULL DEFAULT 3,
    "auto_pause_on_validated_idle" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "activity_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shifts" (
    "id" UUID NOT NULL,
    "factory_id" UUID NOT NULL,
    "policy_id" UUID,
    "name" TEXT NOT NULL,
    "start_time" TEXT NOT NULL,
    "end_time" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "shifts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_records" (
    "id" UUID NOT NULL,
    "worker_id" UUID NOT NULL,
    "shift_id" UUID NOT NULL,
    "check_in_at" TIMESTAMPTZ(6) NOT NULL,
    "check_out_at" TIMESTAMPTZ(6),
    "status" "AttendanceStatus" NOT NULL DEFAULT 'CHECKED_IN',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cameras" (
    "id" UUID NOT NULL,
    "factory_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "source_type" "CameraSourceType" NOT NULL,
    "device_index" INTEGER,
    "secret_ref" TEXT,
    "status" "CameraStatus" NOT NULL DEFAULT 'OFFLINE',
    "last_seen_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "cameras_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "camera_zones" (
    "id" UUID NOT NULL,
    "camera_id" UUID NOT NULL,
    "workstation_id" UUID,
    "name" TEXT NOT NULL,
    "polygon_config" JSONB NOT NULL,
    "expected_task_type" "ActivityEventType",
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "camera_zones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tracking_sessions" (
    "id" UUID NOT NULL,
    "camera_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(6),
    "model_version" TEXT NOT NULL,
    "status" "TrackingSessionStatus" NOT NULL DEFAULT 'ACTIVE',

    CONSTRAINT "tracking_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "worker_camera_assignments" (
    "id" UUID NOT NULL,
    "worker_id" UUID NOT NULL,
    "camera_id" UUID NOT NULL,
    "tracking_session_id" UUID NOT NULL,
    "track_id" TEXT NOT NULL,
    "identity_status" "IdentityStatus" NOT NULL DEFAULT 'VERIFIED',
    "valid_from" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "valid_to" TIMESTAMPTZ(6),
    "verified_by_id" UUID NOT NULL,

    CONSTRAINT "worker_camera_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activity_events" (
    "id" UUID NOT NULL,
    "factory_id" UUID NOT NULL,
    "worker_id" UUID,
    "camera_id" UUID NOT NULL,
    "tracking_session_id" UUID NOT NULL,
    "track_id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "event_type" "ActivityEventType" NOT NULL,
    "identity_status" "IdentityStatus" NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL,
    "observed_at" TIMESTAMPTZ(6) NOT NULL,
    "model_version" TEXT NOT NULL,
    "evidence_json" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "activity_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_sessions" (
    "id" UUID NOT NULL,
    "factory_id" UUID NOT NULL,
    "worker_id" UUID NOT NULL,
    "attendance_id" UUID NOT NULL,
    "status" "TimerState" NOT NULL DEFAULT 'NOT_STARTED',
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "work_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_intervals" (
    "id" UUID NOT NULL,
    "work_session_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "ended_at" TIMESTAMPTZ(6),
    "interval_type" "IntervalType" NOT NULL,
    "source_event_id" UUID,

    CONSTRAINT "work_intervals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timer_events" (
    "id" UUID NOT NULL,
    "work_session_id" UUID NOT NULL,
    "event_type" "TimerEventType" NOT NULL,
    "from_state" "TimerState" NOT NULL,
    "to_state" "TimerState" NOT NULL,
    "actor_id" UUID,
    "reason" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "timer_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inactivity_events" (
    "id" UUID NOT NULL,
    "factory_id" UUID NOT NULL,
    "worker_id" UUID NOT NULL,
    "work_session_id" UUID,
    "start_at" TIMESTAMPTZ(6) NOT NULL,
    "validated_at" TIMESTAMPTZ(6),
    "resolved_at" TIMESTAMPTZ(6),
    "status" "InactivityStatus" NOT NULL DEFAULT 'CANDIDATE',
    "evidence_summary" JSONB,

    CONSTRAINT "inactivity_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "alerts" (
    "id" UUID NOT NULL,
    "factory_id" UUID NOT NULL,
    "department_id" UUID,
    "worker_id" UUID,
    "camera_id" UUID,
    "alert_type" "AlertType" NOT NULL,
    "severity" "AlertSeverity" NOT NULL DEFAULT 'WARNING',
    "status" "AlertStatus" NOT NULL DEFAULT 'OPEN',
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "acknowledged_by_id" UUID,
    "acknowledged_at" TIMESTAMPTZ(6),
    "resolved_by_id" UUID,
    "resolved_at" TIMESTAMPTZ(6),
    "resolution_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "factory_id" UUID,
    "actor_id" UUID,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "before_json" JSONB,
    "after_json" JSONB,
    "ip_address" TEXT,
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_outbox" (
    "id" UUID NOT NULL,
    "event_id" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "OutboxStatus" NOT NULL DEFAULT 'PENDING',
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "notification_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "factories_code_key" ON "factories"("code");

-- CreateIndex
CREATE INDEX "departments_factory_id_idx" ON "departments"("factory_id");

-- CreateIndex
CREATE UNIQUE INDEX "departments_factory_id_code_key" ON "departments"("factory_id", "code");

-- CreateIndex
CREATE INDEX "workstations_department_id_idx" ON "workstations"("department_id");

-- CreateIndex
CREATE UNIQUE INDEX "workstations_department_id_code_key" ON "workstations"("department_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "roles_name_key" ON "roles"("name");

-- CreateIndex
CREATE UNIQUE INDEX "permissions_key_key" ON "permissions"("key");

-- CreateIndex
CREATE INDEX "user_roles_user_id_idx" ON "user_roles"("user_id");

-- CreateIndex
CREATE INDEX "user_roles_factory_id_idx" ON "user_roles"("factory_id");

-- CreateIndex
CREATE INDEX "user_roles_department_id_idx" ON "user_roles"("department_id");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_tokens_token_hash_key" ON "refresh_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "refresh_tokens_user_id_idx" ON "refresh_tokens"("user_id");

-- CreateIndex
CREATE INDEX "refresh_tokens_family_id_idx" ON "refresh_tokens"("family_id");

-- CreateIndex
CREATE UNIQUE INDEX "workers_user_id_key" ON "workers"("user_id");

-- CreateIndex
CREATE INDEX "workers_factory_id_idx" ON "workers"("factory_id");

-- CreateIndex
CREATE INDEX "workers_department_id_idx" ON "workers"("department_id");

-- CreateIndex
CREATE INDEX "workers_status_idx" ON "workers"("status");

-- CreateIndex
CREATE UNIQUE INDEX "workers_factory_id_employee_code_key" ON "workers"("factory_id", "employee_code");

-- CreateIndex
CREATE UNIQUE INDEX "worker_badges_badge_hash_key" ON "worker_badges"("badge_hash");

-- CreateIndex
CREATE INDEX "worker_badges_worker_id_idx" ON "worker_badges"("worker_id");

-- CreateIndex
CREATE UNIQUE INDEX "activity_policies_factory_id_name_key" ON "activity_policies"("factory_id", "name");

-- CreateIndex
CREATE INDEX "shifts_factory_id_idx" ON "shifts"("factory_id");

-- CreateIndex
CREATE UNIQUE INDEX "shifts_factory_id_name_key" ON "shifts"("factory_id", "name");

-- CreateIndex
CREATE INDEX "attendance_records_worker_id_check_in_at_idx" ON "attendance_records"("worker_id", "check_in_at");

-- CreateIndex
CREATE INDEX "attendance_records_status_idx" ON "attendance_records"("status");

-- CreateIndex
CREATE INDEX "cameras_factory_id_idx" ON "cameras"("factory_id");

-- CreateIndex
CREATE INDEX "cameras_status_idx" ON "cameras"("status");

-- CreateIndex
CREATE UNIQUE INDEX "cameras_factory_id_code_key" ON "cameras"("factory_id", "code");

-- CreateIndex
CREATE INDEX "camera_zones_camera_id_idx" ON "camera_zones"("camera_id");

-- CreateIndex
CREATE INDEX "tracking_sessions_camera_id_status_idx" ON "tracking_sessions"("camera_id", "status");

-- CreateIndex
CREATE INDEX "worker_camera_assignments_camera_id_tracking_session_id_tra_idx" ON "worker_camera_assignments"("camera_id", "tracking_session_id", "track_id");

-- CreateIndex
CREATE INDEX "worker_camera_assignments_worker_id_idx" ON "worker_camera_assignments"("worker_id");

-- CreateIndex
CREATE UNIQUE INDEX "activity_events_event_id_key" ON "activity_events"("event_id");

-- CreateIndex
CREATE INDEX "activity_events_factory_id_observed_at_idx" ON "activity_events"("factory_id", "observed_at");

-- CreateIndex
CREATE INDEX "activity_events_worker_id_observed_at_idx" ON "activity_events"("worker_id", "observed_at");

-- CreateIndex
CREATE INDEX "activity_events_camera_id_tracking_session_id_idx" ON "activity_events"("camera_id", "tracking_session_id");

-- CreateIndex
CREATE INDEX "work_sessions_factory_id_status_idx" ON "work_sessions"("factory_id", "status");

-- CreateIndex
CREATE INDEX "work_sessions_worker_id_started_at_idx" ON "work_sessions"("worker_id", "started_at");

-- CreateIndex
CREATE INDEX "work_intervals_work_session_id_started_at_idx" ON "work_intervals"("work_session_id", "started_at");

-- CreateIndex
CREATE UNIQUE INDEX "timer_events_idempotency_key_key" ON "timer_events"("idempotency_key");

-- CreateIndex
CREATE INDEX "timer_events_work_session_id_occurred_at_idx" ON "timer_events"("work_session_id", "occurred_at");

-- CreateIndex
CREATE INDEX "inactivity_events_factory_id_status_idx" ON "inactivity_events"("factory_id", "status");

-- CreateIndex
CREATE INDEX "inactivity_events_worker_id_start_at_idx" ON "inactivity_events"("worker_id", "start_at");

-- CreateIndex
CREATE INDEX "alerts_factory_id_status_created_at_idx" ON "alerts"("factory_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "alerts_worker_id_idx" ON "alerts"("worker_id");

-- CreateIndex
CREATE INDEX "audit_logs_factory_id_created_at_idx" ON "audit_logs"("factory_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_entity_type_entity_id_idx" ON "audit_logs"("entity_type", "entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "notification_outbox_event_id_key" ON "notification_outbox"("event_id");

-- CreateIndex
CREATE INDEX "notification_outbox_status_created_at_idx" ON "notification_outbox"("status", "created_at");

-- AddForeignKey
ALTER TABLE "departments" ADD CONSTRAINT "departments_factory_id_fkey" FOREIGN KEY ("factory_id") REFERENCES "factories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workstations" ADD CONSTRAINT "workstations_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_factory_id_fkey" FOREIGN KEY ("factory_id") REFERENCES "factories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workers" ADD CONSTRAINT "workers_factory_id_fkey" FOREIGN KEY ("factory_id") REFERENCES "factories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workers" ADD CONSTRAINT "workers_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workers" ADD CONSTRAINT "workers_workstation_id_fkey" FOREIGN KEY ("workstation_id") REFERENCES "workstations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workers" ADD CONSTRAINT "workers_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "shifts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workers" ADD CONSTRAINT "workers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "worker_badges" ADD CONSTRAINT "worker_badges_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "workers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_policies" ADD CONSTRAINT "activity_policies_factory_id_fkey" FOREIGN KEY ("factory_id") REFERENCES "factories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_factory_id_fkey" FOREIGN KEY ("factory_id") REFERENCES "factories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "activity_policies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "workers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cameras" ADD CONSTRAINT "cameras_factory_id_fkey" FOREIGN KEY ("factory_id") REFERENCES "factories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "camera_zones" ADD CONSTRAINT "camera_zones_camera_id_fkey" FOREIGN KEY ("camera_id") REFERENCES "cameras"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "camera_zones" ADD CONSTRAINT "camera_zones_workstation_id_fkey" FOREIGN KEY ("workstation_id") REFERENCES "workstations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tracking_sessions" ADD CONSTRAINT "tracking_sessions_camera_id_fkey" FOREIGN KEY ("camera_id") REFERENCES "cameras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "worker_camera_assignments" ADD CONSTRAINT "worker_camera_assignments_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "workers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "worker_camera_assignments" ADD CONSTRAINT "worker_camera_assignments_camera_id_fkey" FOREIGN KEY ("camera_id") REFERENCES "cameras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "worker_camera_assignments" ADD CONSTRAINT "worker_camera_assignments_tracking_session_id_fkey" FOREIGN KEY ("tracking_session_id") REFERENCES "tracking_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "worker_camera_assignments" ADD CONSTRAINT "worker_camera_assignments_verified_by_id_fkey" FOREIGN KEY ("verified_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_events" ADD CONSTRAINT "activity_events_factory_id_fkey" FOREIGN KEY ("factory_id") REFERENCES "factories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_events" ADD CONSTRAINT "activity_events_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "workers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_events" ADD CONSTRAINT "activity_events_camera_id_fkey" FOREIGN KEY ("camera_id") REFERENCES "cameras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_events" ADD CONSTRAINT "activity_events_tracking_session_id_fkey" FOREIGN KEY ("tracking_session_id") REFERENCES "tracking_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_sessions" ADD CONSTRAINT "work_sessions_factory_id_fkey" FOREIGN KEY ("factory_id") REFERENCES "factories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_sessions" ADD CONSTRAINT "work_sessions_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "workers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_sessions" ADD CONSTRAINT "work_sessions_attendance_id_fkey" FOREIGN KEY ("attendance_id") REFERENCES "attendance_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_intervals" ADD CONSTRAINT "work_intervals_work_session_id_fkey" FOREIGN KEY ("work_session_id") REFERENCES "work_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timer_events" ADD CONSTRAINT "timer_events_work_session_id_fkey" FOREIGN KEY ("work_session_id") REFERENCES "work_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timer_events" ADD CONSTRAINT "timer_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inactivity_events" ADD CONSTRAINT "inactivity_events_factory_id_fkey" FOREIGN KEY ("factory_id") REFERENCES "factories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inactivity_events" ADD CONSTRAINT "inactivity_events_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "workers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inactivity_events" ADD CONSTRAINT "inactivity_events_work_session_id_fkey" FOREIGN KEY ("work_session_id") REFERENCES "work_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_factory_id_fkey" FOREIGN KEY ("factory_id") REFERENCES "factories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "workers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_camera_id_fkey" FOREIGN KEY ("camera_id") REFERENCES "cameras"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_acknowledged_by_id_fkey" FOREIGN KEY ("acknowledged_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_resolved_by_id_fkey" FOREIGN KEY ("resolved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_factory_id_fkey" FOREIGN KEY ("factory_id") REFERENCES "factories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Partial unique index: at most one open work session per worker
CREATE UNIQUE INDEX "uniq_open_work_session_per_worker"
ON "work_sessions" ("worker_id")
WHERE "ended_at" IS NULL;

-- Partial unique index: at most one open active interval per work session
CREATE UNIQUE INDEX "uniq_open_active_interval_per_session"
ON "work_intervals" ("work_session_id")
WHERE "ended_at" IS NULL AND "interval_type" = 'ACTIVE';

-- Partial unique index: at most one active (unrevoked) badge token per badge_uid
CREATE UNIQUE INDEX "uniq_active_badge_uid"
ON "worker_badges" ("badge_uid")
WHERE "revoked_at" IS NULL;

-- Check constraint: prevent negative durations in work_intervals and attendance_records
ALTER TABLE "work_intervals"
ADD CONSTRAINT "chk_work_intervals_non_negative_duration"
CHECK ("ended_at" IS NULL OR "ended_at" >= "started_at");

ALTER TABLE "attendance_records"
ADD CONSTRAINT "chk_attendance_non_negative_duration"
CHECK ("check_out_at" IS NULL OR "check_out_at" >= "check_in_at");
