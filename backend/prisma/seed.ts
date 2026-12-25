import path from 'node:path';
import crypto from 'node:crypto';
import argon2 from 'argon2';
import dotenv from 'dotenv';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, RoleName } from '@prisma/client';
import { Pool } from 'pg';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const DATABASE_URL =
  process.env.DATABASE_URL ??
  'postgresql://workforce_app:CHANGE_ME_LOCAL_ONLY@127.0.0.1:5432/workforce_demo';

const pool = new Pool({ connectionString: DATABASE_URL });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

const ROLE_PERMISSIONS: Record<RoleName, string[]> = {
  SUPER_ADMIN: [
    'factories:manage',
    'departments:manage',
    'users:manage',
    'roles:manage',
    'workers:read',
    'workers:write',
    'attendance:manage',
    'timers:manage',
    'timers:correct',
    'cameras:manage',
    'tracks:verify',
    'alerts:read',
    'alerts:review',
    'reports:read',
    'audit:read',
    'system:health',
  ],
  FACTORY_ADMIN: [
    'departments:manage',
    'users:manage',
    'workers:read',
    'workers:write',
    'attendance:manage',
    'timers:manage',
    'timers:correct',
    'cameras:manage',
    'tracks:verify',
    'alerts:read',
    'alerts:review',
    'reports:read',
    'audit:read',
  ],
  SUPERVISOR: [
    'workers:read',
    'attendance:manage',
    'timers:manage',
    'timers:correct',
    'tracks:verify',
    'alerts:read',
    'alerts:review',
    'reports:read',
  ],
  SYSTEM_OPERATOR: [
    'cameras:manage',
    'system:health',
    'alerts:read',
  ],
  WORKER: [
    'self:read',
    'self:dispute',
  ],
};

function hashBadge(uid: string): string {
  return crypto.createHash('sha256').update(uid).digest('hex');
}

async function main() {
  if (process.env.APP_ENV === 'production') {
    throw new Error('Refusing to run local demo seed in production environment.');
  }

  console.log('Seeding local-only demonstration data...');

  const allKeys = Array.from(new Set(Object.values(ROLE_PERMISSIONS).flat()));
  for (const key of allKeys) {
    await prisma.permission.upsert({
      where: { key },
      update: {},
      create: { key, description: `Permission ${key}` },
    });
  }

  for (const [roleName, permKeys] of Object.entries(ROLE_PERMISSIONS) as [RoleName, string[]][]) {
    const role = await prisma.role.upsert({
      where: { name: roleName },
      update: {},
      create: { name: roleName, description: `${roleName} role` },
    });

    const perms = await prisma.permission.findMany({
      where: { key: { in: permKeys } },
    });

    for (const perm of perms) {
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: perm.id } },
        update: {},
        create: { roleId: role.id, permissionId: perm.id },
      });
    }
  }

  const factory = await prisma.factory.upsert({
    where: { code: 'FAC-DEMO-01' },
    update: {},
    create: {
      name: 'Demo Assembly Plant 1',
      code: 'FAC-DEMO-01',
      address: 'Local Demo Facility',
      timezone: 'Asia/Kolkata',
      status: 'ACTIVE',
    },
  });

  const dept = await prisma.department.upsert({
    where: { factoryId_code: { factoryId: factory.id, code: 'DEPT-ASM-01' } },
    update: {},
    create: {
      factoryId: factory.id,
      name: 'Precision Assembly',
      code: 'DEPT-ASM-01',
      status: 'ACTIVE',
    },
  });

  const workstationA = await prisma.workstation.upsert({
    where: { departmentId_code: { departmentId: dept.id, code: 'WS-01' } },
    update: {},
    create: {
      departmentId: dept.id,
      name: 'Assembly Bench A',
      code: 'WS-01',
      zoneConfig: { expectedTask: 'ASSEMBLY', description: 'Primary laptop-webcam bench' },
    },
  });

  const workstationB = await prisma.workstation.upsert({
    where: { departmentId_code: { departmentId: dept.id, code: 'WS-02' } },
    update: {},
    create: {
      departmentId: dept.id,
      name: 'Inspection Station B',
      code: 'WS-02',
      zoneConfig: { expectedTask: 'QUALITY_INSPECTION', description: 'Stationary inspection zone' },
    },
  });

  const policy = await prisma.activityPolicy.upsert({
    where: { factoryId_name: { factoryId: factory.id, name: 'Demo Conservative Policy' } },
    update: {
      samplingWindowSeconds: 3,
      stationaryCandidateSec: 3,
      warningPeriodSeconds: 2,
      inactivityValidationSec: 2,
      resumeValidationSeconds: 1,
      autoPauseOnValidatedIdle: true,
    },
    create: {
      factoryId: factory.id,
      name: 'Demo Conservative Policy',
      samplingWindowSeconds: 3,
      stationaryCandidateSec: 3,
      warningPeriodSeconds: 2,
      inactivityValidationSec: 2,
      resumeValidationSeconds: 1,
      autoPauseOnValidatedIdle: true,
    },
  });

  const shift = await prisma.shift.upsert({
    where: { factoryId_name: { factoryId: factory.id, name: 'Day Shift A' } },
    update: {},
    create: {
      factoryId: factory.id,
      policyId: policy.id,
      name: 'Day Shift A',
      startTime: '08:00',
      endTime: '17:00',
    },
  });

  // LOCAL-ONLY DEMO CREDENTIALS: Change passwords before any shared or production deployment.
  const localDemoPassword = process.env.DEMO_SEED_PASSWORD ?? 'LocalDemo#2026!';
  const passwordHash = await argon2.hash(localDemoPassword, { type: argon2.argon2id });

  const demoUsers: Array<{
    email: string;
    fullName: string;
    role: RoleName;
    factoryId: string | null;
    departmentId: string | null;
  }> = [
    {
      email: 'superadmin@local.demo',
      fullName: 'Local Super Admin',
      role: 'SUPER_ADMIN',
      factoryId: null,
      departmentId: null,
    },
    {
      email: 'factoryadmin@local.demo',
      fullName: 'Local Factory Admin',
      role: 'FACTORY_ADMIN',
      factoryId: factory.id,
      departmentId: null,
    },
    {
      email: 'supervisor@local.demo',
      fullName: 'Local Shift Supervisor',
      role: 'SUPERVISOR',
      factoryId: factory.id,
      departmentId: dept.id,
    },
    {
      email: 'operator@local.demo',
      fullName: 'Local System Operator',
      role: 'SYSTEM_OPERATOR',
      factoryId: factory.id,
      departmentId: null,
    },
    {
      email: 'worker1@local.demo',
      fullName: 'Aarav Sharma',
      role: 'WORKER',
      factoryId: factory.id,
      departmentId: dept.id,
    },
    {
      email: 'worker2@local.demo',
      fullName: 'Priya Nair',
      role: 'WORKER',
      factoryId: factory.id,
      departmentId: dept.id,
    },
  ];

  const userMap = new Map<string, string>();
  for (const item of demoUsers) {
    const user = await prisma.user.upsert({
      where: { email: item.email },
      update: {},
      create: {
        email: item.email,
        fullName: item.fullName,
        passwordHash,
        status: 'ACTIVE',
        mustChangePassword: true,
      },
    });
    userMap.set(item.email, user.id);

    const role = await prisma.role.findUniqueOrThrow({ where: { name: item.role } });
    const existingAssignment = await prisma.userRole.findFirst({
      where: { userId: user.id, roleId: role.id, factoryId: item.factoryId },
    });
    if (!existingAssignment) {
      await prisma.userRole.create({
        data: {
          userId: user.id,
          roleId: role.id,
          factoryId: item.factoryId,
          departmentId: item.departmentId,
        },
      });
    }
  }

  const worker1 = await prisma.worker.upsert({
    where: { factoryId_employeeCode: { factoryId: factory.id, employeeCode: 'EMP-1001' } },
    update: {},
    create: {
      factoryId: factory.id,
      departmentId: dept.id,
      workstationId: workstationA.id,
      shiftId: shift.id,
      userId: userMap.get('worker1@local.demo'),
      employeeCode: 'EMP-1001',
      name: 'Aarav Sharma',
      status: 'ACTIVE',
    },
  });

  const worker2 = await prisma.worker.upsert({
    where: { factoryId_employeeCode: { factoryId: factory.id, employeeCode: 'EMP-1002' } },
    update: {},
    create: {
      factoryId: factory.id,
      departmentId: dept.id,
      workstationId: workstationB.id,
      shiftId: shift.id,
      userId: userMap.get('worker2@local.demo'),
      employeeCode: 'EMP-1002',
      name: 'Priya Nair',
      status: 'ACTIVE',
    },
  });

  await prisma.workerBadge.upsert({
    where: { badgeHash: hashBadge('BADGE-LOCAL-1001') },
    update: {},
    create: {
      workerId: worker1.id,
      badgeUid: 'BADGE-LOCAL-1001',
      badgeHash: hashBadge('BADGE-LOCAL-1001'),
    },
  });

  await prisma.workerBadge.upsert({
    where: { badgeHash: hashBadge('BADGE-LOCAL-1002') },
    update: {},
    create: {
      workerId: worker2.id,
      badgeUid: 'BADGE-LOCAL-1002',
      badgeHash: hashBadge('BADGE-LOCAL-1002'),
    },
  });

  const camera = await prisma.camera.upsert({
    where: { factoryId_code: { factoryId: factory.id, code: 'CAM-WEBCAM-01' } },
    update: {},
    create: {
      factoryId: factory.id,
      code: 'CAM-WEBCAM-01',
      name: 'Laptop Demo Webcam',
      sourceType: 'WEBCAM',
      deviceIndex: 0,
      status: 'OFFLINE',
    },
  });

  const existingZone = await prisma.cameraZone.findFirst({
    where: { cameraId: camera.id, name: 'Demo Bench Full Frame' },
  });
  if (!existingZone) {
    await prisma.cameraZone.create({
      data: {
        cameraId: camera.id,
        workstationId: workstationA.id,
        name: 'Demo Bench Full Frame',
        polygonConfig: { points: [[0, 0], [1, 0], [1, 1], [0, 1]] },
        expectedTaskType: 'ASSEMBLY',
      },
    });
  }

  console.log('Local demo seed complete. Factory ID:', factory.id, 'Camera ID:', camera.id);
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
