// P15-05 — k6 load test: GET /api/v1/students over a 10,000-student tenant.
// Threshold: p95 list latency ≤ 300 ms (PRD success metric).
//
// Run against the seeded local backend:
//   k6 run -e API_BASE=http://localhost:4000 -e PERF_EMAIL=... -e PERF_PASSWORD=... perf/students-list.js

/* global __ENV */
import http from "k6/http";
import { check } from "k6";

export const options = {
  // 5 req/s for 24 s = 120 requests, staying comfortably inside the general
  // 300/min/user throttler (ADR-007) while exercising the 10k-student list.
  scenarios: {
    list: {
      executor: "constant-arrival-rate",
      rate: 5,
      timeUnit: "1s",
      duration: "24s",
      preAllocatedVUs: 5,
      maxVUs: 10,
    },
  },
  thresholds: {
    http_req_duration: ["p(95)<300"],
    http_req_failed: ["rate<0.01"],
  },
};

const API_BASE = __ENV.API_BASE ?? "http://localhost:4000";
const EMAIL = __ENV.PERF_EMAIL ?? "perf.admin@example.test";
const PASSWORD = __ENV.PERF_PASSWORD ?? "Perf-School-Passphrase-1";

export function setup() {
  const csrfRes = http.get(`${API_BASE}/api/v1/auth/csrf`);
  const csrfToken = csrfRes.json("data.csrfToken");
  const csrfCookie = csrfRes.headers["Set-Cookie"].split(";")[0];
  const login = http.post(
    `${API_BASE}/api/v1/auth/login`,
    JSON.stringify({ email: EMAIL, password: PASSWORD }),
    {
      headers: {
        "Content-Type": "application/json",
        Cookie: csrfCookie,
        "X-CSRF-Token": csrfToken,
      },
    },
  );
  check(login, { "login ok": (res) => res.status === 200 });
  const setCookies = login.headers["Set-Cookie"] ?? "";
  const sidMatch = /sms_sid=([^;]+)/.exec(setCookies);
  if (!sidMatch) throw new Error("login did not return a session cookie");
  return {
    sid: sidMatch[1],
    csrf: csrfToken,
    csrfCookie,
  };
}

export default function (data) {
  const pages = [1, 2, 5, 10, 20, 50];
  const page = pages[Math.floor(Math.random() * pages.length)];
  const searches = [
    "",
    "",
    "",
    "Perf Student 001",
    "Perf Guardian 02",
    "PERF-00",
  ];
  const search = searches[Math.floor(Math.random() * searches.length)];
  const url =
    `${API_BASE}/api/v1/students?page=${page}&pageSize=25&sortBy=fullName&sortOrder=asc` +
    (search ? `&search=${encodeURIComponent(search)}` : "");
  const res = http.get(url, {
    headers: {
      Cookie: `${data.csrfCookie}; sms_sid=${data.sid}`,
    },
  });
  check(res, {
    "status 200": (r) => r.status === 200,
    "items returned": (r) => (r.json("data.items") ?? []).length <= 25,
  });
}
