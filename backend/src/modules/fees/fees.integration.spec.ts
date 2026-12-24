import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  FeeStructure,
  FeeType,
  GenerateInvoicesPreview,
  GenerateInvoicesResult,
  Invoice,
  InvoiceList,
  Payment,
  PaymentList,
  Student,
  SuccessEnvelope,
} from "@sms/contracts";
import { P5Fixture } from "../../test-support/fixture.js";

// P10-02..P10-06 integration: fee setup, manual invoice CRUD, class generation
// preview + idempotent execute, numbering concurrency, payment record →
// verify/reject → allocation → void/reversal, server-computed balances and
// totals, finance permissions, segregation of duties and the audit trail.

const fx = new P5Fixture();

beforeAll(async () => {
  await fx.start();
});

afterAll(async () => {
  await fx.stop();
});

interface Structure {
  yearId: string;
  classAId: string;
  classBId: string;
  sectionAId: string;
  sectionBId: string;
  subjectId: string;
}

async function createStructure(sid: string, label: string): Promise<Structure> {
  const year = await fx.postWithCsrf(sid, "/api/v1/academic-years", {
    name: `Year ${label}`,
    startsOn: "2026-01-01",
    endsOn: "2026-12-31",
  });
  const classA = await fx.postWithCsrf(sid, "/api/v1/classes", {
    name: `Class 6 ${label}`,
    code: `C6${label}`,
  });
  const classB = await fx.postWithCsrf(sid, "/api/v1/classes", {
    name: `Class 7 ${label}`,
    code: `C7${label}`,
  });
  const classAId = (classA.body as SuccessEnvelope<{ id: string }>).data.id;
  const classBId = (classB.body as SuccessEnvelope<{ id: string }>).data.id;
  const sectionA = await fx.postWithCsrf(sid, "/api/v1/sections", {
    classId: classAId,
    name: "A",
    capacity: 40,
  });
  const sectionB = await fx.postWithCsrf(sid, "/api/v1/sections", {
    classId: classBId,
    name: "B",
    capacity: 40,
  });
  const subject = await fx.postWithCsrf(sid, "/api/v1/subjects", {
    name: `Mathematics ${label}`,
    code: `M${label}`,
  });
  const yearId = (year.body as SuccessEnvelope<{ id: string }>).data.id;
  await fx.postWithCsrf(
    sid,
    `/api/v1/academic-years/${yearId}/set-current`,
    {},
  );
  return {
    yearId,
    classAId,
    classBId,
    sectionAId: (sectionA.body as SuccessEnvelope<{ id: string }>).data.id,
    sectionBId: (sectionB.body as SuccessEnvelope<{ id: string }>).data.id,
    subjectId: (subject.body as SuccessEnvelope<{ id: string }>).data.id,
  };
}

let rollCounter = 500;

async function addStudent(
  sid: string,
  structure: Structure,
  name: string,
  section: "A" | "B",
): Promise<string> {
  rollCounter += 1;
  const created = await fx.postWithCsrf(sid, "/api/v1/students", {
    fullName: name,
    enrollment: {
      academicYearId: structure.yearId,
      classId: section === "A" ? structure.classAId : structure.classBId,
      sectionId: section === "A" ? structure.sectionAId : structure.sectionBId,
      rollNo: rollCounter,
    },
  });
  if (created.status !== 201) {
    throw new Error(
      `student create failed: ${created.status} ${JSON.stringify(created.body)}`,
    );
  }
  return (created.body as SuccessEnvelope<Student>).data.id;
}

function data<T>(res: request.Response): T {
  return (res.body as SuccessEnvelope<T>).data;
}

async function addMember(
  schoolId: string,
  userId: string,
  role: "teacher" | "accountant",
  adminUserId: string,
): Promise<void> {
  await fx.ownerRun(
    { schoolId, userId: adminUserId },
    `INSERT INTO school_memberships (school_id, user_id, role, status)
     VALUES ($1, $2, $3, 'active')`,
    [schoolId, userId, role],
  );
}

async function switchSchool(sid: string, schoolId: string): Promise<void> {
  const res = await fx.postWithCsrf(sid, "/api/v1/auth/active-school", {
    schoolId,
  });
  expect(res.status).toBe(200);
}

let sid = "";
let adminUserId = "";
let schoolId = "";
let structure: Structure;
let feeTypeId = "";
let structureId = "";
const studentIds: string[] = [];

async function createInvoice(input: Record<string, unknown>): Promise<Invoice> {
  const res = await fx.postWithCsrf(sid, "/api/v1/invoices", input);
  if (res.status !== 201) {
    throw new Error(
      `invoice create failed: ${res.status} ${JSON.stringify(res.body)}`,
    );
  }
  return data<Invoice>(res);
}

async function getInvoice(id: string): Promise<Invoice> {
  const res = await fx.authed(
    request(fx.app.getHttpServer()).get(`/api/v1/invoices/${id}`),
    sid,
  );
  expect(res.status).toBe(200);
  return data<Invoice>(res);
}

async function recordPayment(
  body: Record<string, unknown>,
  key: string,
): Promise<Payment> {
  const res = await fx
    .postWithCsrf(sid, "/api/v1/payments", body)
    .set("Idempotency-Key", key);
  if (res.status !== 201) {
    throw new Error(
      `payment record failed: ${res.status} ${JSON.stringify(res.body)}`,
    );
  }
  return data<Payment>(res);
}

async function verifyPayment(
  paymentId: string,
  body: Record<string, unknown> = {},
): Promise<Payment> {
  const res = await fx.postWithCsrf(
    sid,
    `/api/v1/payments/${paymentId}/verify`,
    body,
  );
  if (res.status !== 200) {
    throw new Error(
      `payment verify failed: ${res.status} ${JSON.stringify(res.body)}`,
    );
  }
  return data<Payment>(res);
}

beforeAll(async () => {
  const admin = await fx.registerAdmin("fees");
  sid = admin.sid;
  adminUserId = admin.userId;
  schoolId = admin.schoolId;
  structure = await createStructure(sid, "Fees");
  const feeType = await fx.postWithCsrf(sid, "/api/v1/fee-types", {
    name: "Tuition",
    code: "tuition",
  });
  expect(feeType.status).toBe(201);
  feeTypeId = data<FeeType>(feeType).id;
  expect(data<FeeType>(feeType).code).toBe("TUITION");
  const feeStructure = await fx.postWithCsrf(sid, "/api/v1/fee-structures", {
    academicYearId: structure.yearId,
    classId: structure.classAId,
    feeTypeId,
    amount: "1200.50",
    frequency: "monthly",
    dueDay: 10,
  });
  expect(feeStructure.status).toBe(201);
  structureId = data<FeeStructure>(feeStructure).id;
  studentIds.push(await addStudent(sid, structure, "Fee Student One", "A"));
  studentIds.push(await addStudent(sid, structure, "Fee Student Two", "A"));
  studentIds.push(await addStudent(sid, structure, "Fee Student Three", "A"));
});

describe("P10-02: fee setup, invoice CRUD and class generation", () => {
  it("creates a manual invoice, updates it, and rejects stale versions", async () => {
    const created = await createInvoice({
      studentId: studentIds[0],
      feeTypeId,
      description: "Manual charge",
      amountDue: "1000.00",
      discount: "100.00",
      waiverReason: "Sibling discount",
      dueDate: "2026-09-15",
    });
    expect(created.invoiceNo).toMatch(/^INV-2026-\d{4}$/);
    expect(created.payable).toBe("900.00");
    expect(created.outstanding).toBe("900.00");
    expect(created.status).toBe("open");

    const updated = await fx.sendWithCsrf(
      "patch",
      sid,
      `/api/v1/invoices/${created.id}`,
      { amountDue: "1100.00", version: created.version },
    );
    expect(updated.status).toBe(200);
    expect(data<Invoice>(updated).payable).toBe("1000.00");

    const stale = await fx.sendWithCsrf(
      "patch",
      sid,
      `/api/v1/invoices/${created.id}`,
      { amountDue: "1150.00", version: created.version },
    );
    expect(stale.status).toBe(409);
  });

  it("previews and generates invoices for a class without duplicates", async () => {
    const preview = await fx.postWithCsrf(
      sid,
      "/api/v1/invoices/generate/preview",
      {
        feeStructureId: structureId,
        classId: structure.classAId,
        dueDate: "2026-10-10",
      },
    );
    expect(preview.status).toBe(200);
    const previewData = data<GenerateInvoicesPreview>(preview);
    expect(previewData.eligibleCount).toBe(3);
    expect(previewData.alreadyInvoicedCount).toBe(0);

    const key = `gen-${Date.now()}`;
    const first = await fx
      .postWithCsrf(sid, "/api/v1/invoices/generate", {
        feeStructureId: structureId,
        classId: structure.classAId,
        dueDate: "2026-10-10",
      })
      .set("Idempotency-Key", key);
    expect(first.status).toBe(200);
    const firstData = data<GenerateInvoicesResult>(first);
    expect(firstData.created).toBe(3);
    expect(firstData.skipped).toBe(0);

    // Replay with the same key returns the stored result.
    const replay = await fx
      .postWithCsrf(sid, "/api/v1/invoices/generate", {
        feeStructureId: structureId,
        classId: structure.classAId,
        dueDate: "2026-10-10",
      })
      .set("Idempotency-Key", key);
    expect(replay.status).toBe(200);
    expect(data<GenerateInvoicesResult>(replay).created).toBe(3);

    // A different key regenerates: no duplicates, all skipped.
    const again = await fx
      .postWithCsrf(sid, "/api/v1/invoices/generate", {
        feeStructureId: structureId,
        classId: structure.classAId,
        dueDate: "2026-10-10",
      })
      .set("Idempotency-Key", `${key}-again`);
    expect(again.status).toBe(200);
    const againData = data<GenerateInvoicesResult>(again);
    expect(againData.created).toBe(0);
    expect(againData.skipped).toBe(3);

    const list = await fx.authed(
      request(fx.app.getHttpServer()).get(
        `/api/v1/invoices?feeTypeId=${feeTypeId}&dueFrom=2026-10-10&dueTo=2026-10-10&pageSize=50`,
      ),
      sid,
    );
    expect(list.status).toBe(200);
    expect(data<InvoiceList>(list).totalItems).toBe(3);
  });

  it("voids an invoice with a reason and refuses editing it afterwards", async () => {
    const created = await createInvoice({
      studentId: studentIds[1],
      feeTypeId,
      amountDue: "500.00",
      dueDate: "2026-11-01",
    });
    const voided = await fx.postWithCsrf(
      sid,
      `/api/v1/invoices/${created.id}/void`,
      { reason: "Admission cancelled" },
    );
    expect(voided.status).toBe(200);
    expect(data<Invoice>(voided).status).toBe("void");
    expect(data<Invoice>(voided).outstanding).toBe("0.00");

    const edit = await fx.sendWithCsrf(
      "patch",
      sid,
      `/api/v1/invoices/${created.id}`,
      { amountDue: "600.00", version: created.version },
    );
    expect(edit.status).toBe(409);
  });
});

describe("P10-03: invoice/receipt numbering", () => {
  it("allocates unique sequential numbers under concurrency", async () => {
    const creates = await Promise.all(
      Array.from({ length: 4 }, (_, index) =>
        fx.postWithCsrf(sid, "/api/v1/invoices", {
          studentId: studentIds[2],
          feeTypeId,
          amountDue: "100.00",
          dueDate: `2026-12-0${index + 1}`,
        }),
      ),
    );
    for (const response of creates) expect(response.status).toBe(201);
    const numbers = creates.map(
      (response) => data<Invoice>(response).invoiceNo,
    );
    expect(new Set(numbers).size).toBe(4);
    for (const number of numbers) expect(number).toMatch(/^INV-2026-\d{4}$/);

    const payments = await Promise.all(
      Array.from({ length: 3 }, (_, index) =>
        fx
          .postWithCsrf(sid, "/api/v1/payments", {
            studentId: studentIds[2],
            amount: "10.00",
            method: "cash",
            paidOn: `2026-12-0${index + 1}`,
          })
          .set("Idempotency-Key", `concurrent-payment-${index}-${Date.now()}`),
      ),
    );
    for (const response of payments) expect(response.status).toBe(201);
    const receipts = payments.map(
      (response) => data<Payment>(response).receiptNo,
    );
    expect(new Set(receipts).size).toBe(3);
    for (const receipt of receipts) expect(receipt).toMatch(/^RCP-2026-\d{4}$/);
  });
});

describe("P10-04: payments, segregation, allocation and reversal", () => {
  it("is idempotent on create and enforces recorder ≠ verifier", async () => {
    const invoice = await createInvoice({
      studentId: studentIds[0],
      feeTypeId,
      amountDue: "1000.00",
      dueDate: "2026-08-10",
    });
    const key = `pay-${Date.now()}`;
    const payment = await recordPayment(
      {
        studentId: studentIds[0],
        amount: "1000.00",
        method: "cash",
        reference: "Cash-001",
        paidOn: "2026-08-05",
      },
      key,
    );
    expect(payment.status).toBe("recorded");

    const replay = await fx
      .postWithCsrf(sid, "/api/v1/payments", {
        studentId: studentIds[0],
        amount: "1000.00",
        method: "cash",
        reference: "Cash-001",
        paidOn: "2026-08-05",
      })
      .set("Idempotency-Key", key);
    expect(replay.status).toBe(201);
    expect(data<Payment>(replay).id).toBe(payment.id);

    const selfVerify = await fx.postWithCsrf(
      sid,
      `/api/v1/payments/${payment.id}/verify`,
      {},
    );
    expect(selfVerify.status).toBe(403);

    // Recorder still cannot verify when the setting is on until the override
    // is explicitly enabled; then it records the audited override flag.
    await fx.ownerRun(
      { schoolId, userId: adminUserId },
      `UPDATE school_settings SET allow_payment_self_verify = true WHERE school_id = $1`,
      [schoolId],
    );
    const verified = await verifyPayment(payment.id);
    expect(verified.status).toBe("verified");
    expect(verified.selfVerifyOverride).toBe(true);
    expect(verified.allocations).toHaveLength(1);
    expect(verified.allocations[0]?.invoiceId).toBe(invoice.id);

    const invoiceAfter = await getInvoice(invoice.id);
    expect(invoiceAfter.status).toBe("paid");
    expect(invoiceAfter.paid).toBe("1000.00");
    expect(invoiceAfter.outstanding).toBe("0.00");

    // Void reverses the allocation and reopens the invoice.
    const voided = await fx.postWithCsrf(
      sid,
      `/api/v1/payments/${payment.id}/void`,
      { reason: "Cheque bounced" },
    );
    expect(voided.status).toBe(200);
    expect(data<Payment>(voided).status).toBe("voided");
    const reopened = await getInvoice(invoice.id);
    expect(reopened.status).toBe("open");
    expect(reopened.paid).toBe("0.00");
    expect(reopened.outstanding).toBe("1000.00");
  });

  it("supports partial payment, over-allocation guard and auto oldest-first", async () => {
    const studentId = studentIds[1];
    const oldInvoice = await createInvoice({
      studentId,
      feeTypeId,
      amountDue: "300.00",
      dueDate: "2026-08-01",
    });
    const newInvoice = await createInvoice({
      studentId,
      feeTypeId,
      amountDue: "500.00",
      dueDate: "2026-08-20",
    });
    const partial = await recordPayment(
      {
        studentId,
        amount: "400.00",
        method: "bank",
        paidOn: "2026-08-02",
      },
      `partial-${Date.now()}`,
    );
    // Over-allocation is rejected.
    const over = await fx.postWithCsrf(
      sid,
      `/api/v1/payments/${partial.id}/verify`,
      {
        allocations: [{ invoiceId: oldInvoice.id, amount: "350.00" }],
      },
    );
    expect(over.status).toBe(422);

    const verified = await verifyPayment(partial.id);
    expect(verified.allocations).toHaveLength(2);
    const oldAfter = await getInvoice(oldInvoice.id);
    expect(oldAfter.status).toBe("paid");
    expect(oldAfter.outstanding).toBe("0.00");
    const newAfter = await getInvoice(newInvoice.id);
    expect(newAfter.status).toBe("partially_paid");
    expect(newAfter.paid).toBe("100.00");
    expect(newAfter.outstanding).toBe("400.00");

    // Reject a recorded payment with a reason.
    const rejectedCandidate = await recordPayment(
      {
        studentId,
        amount: "50.00",
        method: "mobile",
        paidOn: "2026-08-03",
      },
      `reject-${Date.now()}`,
    );
    const rejected = await fx.postWithCsrf(
      sid,
      `/api/v1/payments/${rejectedCandidate.id}/reject`,
      { reason: "Wrong reference" },
    );
    expect(rejected.status).toBe(200);
    expect(data<Payment>(rejected).status).toBe("rejected");
  });

  it("blocks a teacher from verifying payments (403)", async () => {
    const teacher = await fx.registerPlainUser(`fees-teacher-${Date.now()}`);
    await addMember(schoolId, teacher.userId, "teacher", adminUserId);
    await switchSchool(teacher.sid, schoolId);
    const payment = await recordPayment(
      {
        studentId: studentIds[2],
        amount: "25.00",
        method: "cash",
        paidOn: "2026-08-04",
      },
      `teacher-check-${Date.now()}`,
    );
    const attempt = await fx.postWithCsrf(
      teacher.sid,
      `/api/v1/payments/${payment.id}/verify`,
      {},
    );
    expect(attempt.status).toBe(403);
  });
});

describe("P10-05: filters, server-computed outstanding and totals", () => {
  it("lists invoices with filters and totals matching the rows", async () => {
    const response = await fx.authed(
      request(fx.app.getHttpServer()).get(
        `/api/v1/invoices?feeTypeId=${feeTypeId}&pageSize=100&sortBy=dueDate&sortOrder=asc`,
      ),
      sid,
    );
    expect(response.status).toBe(200);
    const list = data<InvoiceList>(response);
    expect(list.items.length).toBeGreaterThan(0);
    const sumField = (
      field: "amountDue" | "discount" | "paid" | "outstanding",
    ): number =>
      list.items.reduce((total, item) => total + Number(item[field]), 0);
    expect(Number(list.summary.amountDue)).toBeCloseTo(
      sumField("amountDue"),
      2,
    );
    expect(Number(list.summary.discount)).toBeCloseTo(sumField("discount"), 2);
    expect(Number(list.summary.paid)).toBeCloseTo(sumField("paid"), 2);
    expect(Number(list.summary.outstanding)).toBeCloseTo(
      sumField("outstanding"),
      2,
    );

    const filtered = await fx.authed(
      request(fx.app.getHttpServer()).get(
        `/api/v1/invoices?status=paid&pageSize=100`,
      ),
      sid,
    );
    const paidList = data<InvoiceList>(filtered);
    expect(paidList.items.every((item) => item.status === "paid")).toBe(true);
  });

  it("lists payments with method/status/date filters and allocation details", async () => {
    const response = await fx.authed(
      request(fx.app.getHttpServer()).get(
        `/api/v1/payments?method=bank&pageSize=100`,
      ),
      sid,
    );
    expect(response.status).toBe(200);
    const list = data<PaymentList>(response);
    expect(list.items.length).toBeGreaterThan(0);
    expect(list.items.every((item) => item.method === "bank")).toBe(true);
    const verified = list.items.find((item) => item.status === "verified");
    expect(verified?.allocations.length).toBeGreaterThan(0);
    expect(verified?.unallocated).toBe("0.00");
  });
});

describe("P10-06: finance audit coverage (§5.3 test 10)", () => {
  it("records actor, tenant, action, target and timestamp without secrets", async () => {
    const rows = await fx.ownerRun(
      { schoolId, userId: adminUserId },
      `SELECT action, actor_user_id, school_id, target_type, target_id, summary, created_at
         FROM audit_logs
        WHERE school_id = $1
          AND action IN ('payment.recorded','payment.verified','payment.rejected','payment.voided','invoice.created','invoice.voided','invoice.generated','fee_type.created','fee_structure.created')
        ORDER BY created_at`,
      [schoolId],
    );
    const actions = new Set(rows.rows.map((row) => row.action as string));
    for (const expected of [
      "fee_type.created",
      "fee_structure.created",
      "invoice.created",
      "invoice.generated",
      "invoice.voided",
      "payment.recorded",
      "payment.verified",
      "payment.rejected",
      "payment.voided",
    ]) {
      expect(actions.has(expected), expected).toBe(true);
    }
    for (const row of rows.rows) {
      expect(row.actor_user_id).toBeTruthy();
      expect(row.school_id).toBe(schoolId);
      expect(row.target_type).toBeTruthy();
      expect(row.created_at).toBeTruthy();
      const summary = JSON.stringify(row.summary ?? {});
      for (const forbidden of ["password", "token", "secret", "reference"]) {
        expect(summary.toLowerCase()).not.toContain(forbidden);
      }
    }
  });
});
