#!/usr/bin/env node
// P15-05 — performance dataset: 10,000 students for one school (plus
// guardians, enrollments and an admin login) on the local dev database.
// Idempotent: re-running reuses the perf school and skips if it already has
// 10k students. Refuses NODE_ENV=production (like the normal seed).

import { randomUUID } from "node:crypto";
import console from "node:console";
import { existsSync } from "node:fs";
import process from "node:process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import argon2 from "argon2";
import pg from "pg";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const envPath = resolve(root, ".env");
if (existsSync(envPath)) process.loadEnvFile(envPath);

if (process.env.NODE_ENV === "production") {
  console.error("perf-seed refuses to run with NODE_ENV=production");
  process.exit(1);
}

const ownerUrl = process.env.MIGRATION_DATABASE_URL;
if (!ownerUrl) {
  console.error("MIGRATION_DATABASE_URL is required");
  process.exit(1);
}

const email = process.env.PERF_EMAIL ?? "perf.admin@example.test";
const password = process.env.PERF_PASSWORD ?? "Perf-School-Passphrase-1";
const slug = "perf-school-10k";

const pool = new pg.Pool({ connectionString: ownerUrl });
const client = await pool.connect();

try {
  const hash = await argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });

  const userRow = await client.query(
    `INSERT INTO users (email, name, email_verified_at)
     VALUES ($1, 'Perf Admin', now())
     ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name
     RETURNING id`,
    [email],
  );
  const userId = userRow.rows[0].id;
  await client.query(
    `INSERT INTO password_credentials (user_id, password_hash)
     VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET password_hash = EXCLUDED.password_hash`,
    [userId, hash],
  );

  let schoolRow = await client.query(
    `SELECT id FROM schools WHERE slug = $1 AND status = 'active'`,
    [slug],
  );
  let schoolId;
  await client.query("BEGIN");
  if (schoolRow.rows.length === 0) {
    schoolId = randomUUID();
    await client.query(
      `SELECT set_config('app.current_user_id', $1, true),
              set_config('app.current_school_id', $2, true),
              set_config('app.platform_mode', 'off', true)`,
      [userId, schoolId],
    );
    await client.query(
      `INSERT INTO schools (id, name, slug, status, created_by)
       VALUES ($1, 'Perf School 10k', $2, 'active', $3)`,
      [schoolId, slug, userId],
    );
    await client.query(`INSERT INTO school_settings (school_id) VALUES ($1)`, [
      schoolId,
    ]);
    await client.query(
      `INSERT INTO school_memberships (school_id, user_id, role, status)
       VALUES ($1, $2, 'school_admin', 'active')`,
      [schoolId, userId],
    );
    await client.query(
      `INSERT INTO grading_scales (school_id, name, is_default)
       VALUES ($1, 'Default', true)`,
      [schoolId],
    );
  } else {
    schoolId = schoolRow.rows[0].id;
  }
  await client.query(
    `SELECT set_config('app.current_user_id', $1, true),
            set_config('app.current_school_id', $2, true),
            set_config('app.platform_mode', 'off', true)`,
    [userId, schoolId],
  );
  const existing = await client.query(
    `SELECT count(*)::int AS count FROM students WHERE school_id = $1`,
    [schoolId],
  );
  let seeded = false;
  if (existing.rows[0].count < 10000) {
    const year = await client.query(
      `INSERT INTO academic_years (school_id, name, starts_on, ends_on, status, is_current)
       VALUES ($1, '2026', '2026-01-01', '2026-12-31', 'active', true)
       ON CONFLICT (school_id, name) DO UPDATE SET is_current = true
       RETURNING id`,
      [schoolId],
    );
    const yearId = year.rows[0].id;
    const cls = await client.query(
      `INSERT INTO classes (school_id, name, code)
       VALUES ($1, 'Class 6', 'C6')
       ON CONFLICT (school_id, code) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      [schoolId],
    );
    const classId = cls.rows[0].id;
    const section = await client.query(
      `INSERT INTO sections (school_id, class_id, name, capacity)
       VALUES ($1, $2, 'A', 5000)
       ON CONFLICT (school_id, class_id, name) DO UPDATE SET capacity = EXCLUDED.capacity
       RETURNING id`,
      [schoolId, classId],
    );
    const sectionId = section.rows[0].id;

    await client.query(
      `INSERT INTO students (school_id, student_code, full_name, date_of_birth, gender, status, admitted_on)
       SELECT $1,
              'PERF-' || lpad(g::text, 5, '0'),
              'Perf Student ' || lpad(g::text, 5, '0'),
              DATE '2014-01-01' + (g % 365),
              'unspecified',
              'active',
              DATE '2026-01-05'
       FROM generate_series(1, 10000) AS g`,
      [schoolId],
    );
    await client.query(
      `INSERT INTO student_enrollments (school_id, student_id, academic_year_id, class_id, section_id, roll_no, status)
       SELECT $1, s.id, $2, $3, $4,
              row_number() OVER (ORDER BY s.student_code),
              'active'
       FROM students s WHERE s.school_id = $1`,
      [schoolId, yearId, classId, sectionId],
    );
    await client.query(
      `INSERT INTO guardians (school_id, full_name, phone)
       SELECT $1,
              'Perf Guardian ' || lpad(g::text, 5, '0'),
              '017' || lpad((10000000 + g)::text, 8, '0')
       FROM generate_series(1, 10000) AS g`,
      [schoolId],
    );
    await client.query(
      `INSERT INTO student_guardians (school_id, student_id, guardian_id, relation, is_primary)
       SELECT $1, s.id, g.id, 'father', true
       FROM (SELECT id, row_number() OVER (ORDER BY student_code) AS rn
             FROM students WHERE school_id = $1) s
       JOIN (SELECT id, row_number() OVER (ORDER BY full_name, id) AS rn
             FROM guardians WHERE school_id = $1) g ON g.rn = s.rn`,
      [schoolId],
    );
    seeded = true;
  }
  await client.query("COMMIT");

  const counts = await (async () => {
    await client.query("BEGIN");
    await client.query(`SELECT set_config('app.current_school_id', $1, true)`, [
      schoolId,
    ]);
    const res = await client.query(
      `SELECT count(*)::int AS students FROM students WHERE school_id = $1`,
      [schoolId],
    );
    await client.query("COMMIT");
    return res.rows[0];
  })();

  console.log(
    JSON.stringify({
      seeded,
      email,
      schoolId,
      slug,
      students: counts.students,
    }),
  );
} finally {
  client.release();
  await pool.end();
}
