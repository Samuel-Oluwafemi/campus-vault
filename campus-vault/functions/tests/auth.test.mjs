import assert from "node:assert/strict";
import { before, test } from "node:test";
import {
  createLocalJWKSet,
  exportJWK,
  exportPKCS8,
  generateKeyPair,
  SignJWT,
} from "jose";
import {
  authenticateRequest,
  createWorker,
  firestoreValue,
  updateAcademicProfileBodySchema,
  default as worker,
} from "../src/index.ts";

const projectId = "campus-vault-test";
const serviceOrigin = `https://securetoken.google.com/${projectId}`;
const env = {
  FIREBASE_PROJECT_ID: projectId,
  APP_ORIGIN: "http://localhost:5173",
};
let keySet;
let privateKey;
let keyId;

before(async () => {
  const keys = await generateKeyPair("RS256");
  privateKey = keys.privateKey;
  keyId = "campus-vault-test-key";
  const publicJwk = {
    ...(await exportJWK(keys.publicKey)),
    kid: keyId,
    alg: "RS256",
    use: "sig",
  };
  keySet = createLocalJWKSet({ keys: [publicJwk] });
});

async function createToken(claims = {}) {
  return new SignJWT({
    email: "student@example.test",
    email_verified: true,
    ...claims,
  })
    .setProtectedHeader({ alg: "RS256", kid: keyId })
    .setIssuer(serviceOrigin)
    .setAudience(projectId)
    .setSubject(claims.sub ?? "test-student")
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);
}

async function authenticate(token, requestEnv = env) {
  return authenticateRequest(
    new Request("https://api.example.test/api/v1/auth/session", {
      headers: { Authorization: `Bearer ${token}` },
    }),
    requestEnv,
    keySet,
  );
}

test("accepts a correctly signed, verified Firebase token for the configured project", async () => {
  const result = await authenticate(await createToken());
  assert.ok("claims" in result);
  assert.equal(result.claims.sub, "test-student");
  assert.equal(result.claims.email_verified, true);
});

test("rejects a correctly signed but unverified account", async () => {
  const result = await authenticate(
    await createToken({ email_verified: false }),
  );
  assert.ok("response" in result);
  assert.equal(result.response.status, 403);
  assert.equal((await result.response.json()).error.code, "EMAIL_NOT_VERIFIED");
});

test("rejects a token with the wrong project audience", async () => {
  const token = await new SignJWT({
    email: "student@example.test",
    email_verified: true,
  })
    .setProtectedHeader({ alg: "RS256", kid: keyId })
    .setIssuer(serviceOrigin)
    .setAudience("another-project")
    .setSubject("test-student")
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);
  const result = await authenticate(token);
  assert.ok("response" in result);
  assert.equal(result.response.status, 401);
});

test("rejects a malformed token", async () => {
  const result = await authenticate("not.a.jwt");
  assert.ok("response" in result);
  assert.equal(result.response.status, 401);
});

test("rejects requests without a bearer token before checking configuration", async () => {
  const result = await authenticateRequest(
    new Request("https://api.example.test/api/v1/auth/session"),
    {},
    keySet,
  );
  assert.ok("response" in result);
  assert.equal(result.response.status, 401);
  assert.equal((await result.response.json()).error.code, "AUTH_REQUIRED");
});

test("reports missing Firebase project configuration without accepting a token", async () => {
  const result = await authenticate(await createToken(), {});
  assert.ok("response" in result);
  assert.equal(result.response.status, 503);
  assert.equal((await result.response.json()).error.code, "API_NOT_CONFIGURED");
});

test("accepts a supported level with an optional approved department", () => {
  assert.deepEqual(
    updateAcademicProfileBodySchema.parse({
      departmentId: "geology",
      level: 300,
    }),
    { departmentId: "geology", level: 300 },
  );
  assert.deepEqual(
    updateAcademicProfileBodySchema.parse({ departmentId: null, level: 500 }),
    { departmentId: null, level: 500 },
  );
});

test("rejects unsupported departments, levels, and protected profile fields", () => {
  assert.equal(
    updateAcademicProfileBodySchema.safeParse({
      departmentId: "chemistry",
      level: 300,
    }).success,
    false,
  );
  assert.equal(
    updateAcademicProfileBodySchema.safeParse({
      departmentId: null,
      level: 600,
    }).success,
    false,
  );
  assert.equal(
    updateAcademicProfileBodySchema.safeParse({
      departmentId: "geology",
      level: 300,
      role: "admin",
    }).success,
    false,
  );
});

test("serializes Firestore integer values as decimal strings", () => {
  assert.deepEqual(firestoreValue(400), { integerValue: "400" });
});

test("serves provisional and published geology courses publicly with CORS headers", async () => {
  const serviceAccount = await generateKeyPair("RS256");
  const privateKeyPem = await exportPKCS8(serviceAccount.privateKey);
  const integrationEnv = {
    ...env,
    FIREBASE_SERVICE_ACCOUNT_EMAIL:
      "campus-vault-worker@campus-vault-test.iam.gserviceaccount.com",
    FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: privateKeyPem,
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "oauth2.googleapis.com") {
      return Response.json({
        access_token: "test-google-access-token",
        expires_in: 3600,
        token_type: "Bearer",
      });
    }
    assert.equal(url.hostname, "firestore.googleapis.com");
    if (url.pathname.endsWith("/documents/courses")) {
      return Response.json({
        documents: [
          {
            name: `projects/${projectId}/databases/(default)/documents/courses/gly-101`,
            fields: {
              code: firestoreValue("GLY 101"),
              title: firestoreValue("Introduction to Geology"),
              departmentId: firestoreValue("geology"),
              level: firestoreValue(100),
              semester: firestoreValue("first"),
              isActive: firestoreValue(true),
            },
          },
        ],
      });
    }
    if (url.pathname.endsWith("/documents/resources")) {
      return Response.json({
        documents: [
          {
            name: `projects/${projectId}/databases/(default)/documents/resources/resource-101`,
            fields: { courseId: firestoreValue("GLY 101") },
          },
        ],
      });
    }
    throw new Error(`Unexpected Firestore path: ${url.pathname}`);
  };

  try {
    const response = await worker.fetch(
      new Request(
        "https://api.example.test/api/v1/courses?departmentId=geology",
        {
          headers: { Origin: env.APP_ORIGIN },
        },
      ),
      integrationEnv,
    );
    assert.equal(response.status, 200);
    assert.equal(
      response.headers.get("Access-Control-Allow-Origin"),
      env.APP_ORIGIN,
    );

    const payload = await response.json();
    assert.equal(payload.success, true);
    assert.equal(payload.data.departmentId, "geology");
    assert.equal(payload.data.status, "mixed");
    assert.equal(payload.data.courses.length, 9);
    assert.deepEqual(payload.data.unassignedPastQuestionReferences, [
      "300lv PQ_2025.pdf",
      "Geology 300lvl Past Questions.pdf",
    ]);
    for (const course of payload.data.courses.slice(0, 8)) {
      assert.equal(course.status, "provisional");
      assert.equal(course.title, null);
      assert.equal(course.semester, null);
      assert.equal(course.levelInferred, true);
      assert.equal(course.resourcesAvailable, course.code === "GLY 304");
      assert.ok(Array.isArray(course.sourceFiles));
    }
    assert.deepEqual(payload.data.courses[8], {
      id: "gly-101",
      departmentId: "geology",
      code: "GLY 101",
      title: "Introduction to Geology",
      level: 100,
      semester: "first",
      status: "published",
      levelInferred: false,
      sourceFiles: [],
      resourcesAvailable: true,
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("lists recent profiles only for admins and sorts newest signups first", async () => {
  const serviceAccount = await generateKeyPair("RS256");
  const privateKeyPem = await exportPKCS8(serviceAccount.privateKey);
  const integrationEnv = {
    ...env,
    FIREBASE_SERVICE_ACCOUNT_EMAIL:
      "campus-vault-worker@campus-vault-test.iam.gserviceaccount.com",
    FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: privateKeyPem,
  };
  const createdAt = "2026-12-01T10:00:00.000Z";
  const profileFields = (uid, fullName, email, date, role = "student") => ({
    uid: firestoreValue(uid),
    fullName: firestoreValue(fullName),
    email: firestoreValue(email),
    departmentId: firestoreValue("geology"),
    level: firestoreValue(300),
    role: firestoreValue(role),
    isActive: firestoreValue(true),
    emailVerified: firestoreValue(true),
    createdAt: { timestampValue: date },
    updatedAt: { timestampValue: date },
  });
  const ownProfile = profileFields(
    "test-student",
    "Admin User",
    "admin@example.test",
    createdAt,
    "admin",
  );
  const latestProfile = profileFields(
    "new-student",
    "New Student",
    "new@example.test",
    "2026-12-02T10:00:00.000Z",
  );
  const olderProfile = profileFields(
    "older-student",
    "Older Student",
    "older@example.test",
    "2026-11-30T10:00:00.000Z",
  );
  const listedProfiles = [ownProfile, latestProfile, olderProfile].map(
    (fields) => ({
      name: `projects/${projectId}/databases/(default)/documents/users/${fields.uid.stringValue}`,
      fields,
    }),
  );
  const originalFetch = globalThis.fetch;
  let listRequests = 0;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "oauth2.googleapis.com") {
      return Response.json({
        access_token: "test-google-access-token",
        expires_in: 3600,
        token_type: "Bearer",
      });
    }
    if (url.pathname.endsWith("/documents/users/test-student")) {
      return Response.json({ fields: ownProfile });
    }
    if (url.pathname.endsWith("/documents/:runQuery")) {
      listRequests += 1;
      assert.equal(init.method, "POST");
      const query = JSON.parse(String(init.body)).structuredQuery;
      assert.deepEqual(query.orderBy, [
        { field: { fieldPath: "createdAt" }, direction: "DESCENDING" },
      ]);
      assert.equal(query.limit, 100);
      return Response.json(listedProfiles.map((document) => ({ document })));
    }
    throw new Error(`Unexpected Firestore path: ${url.pathname}`);
  };

  try {
    const app = createWorker(keySet);
    const token = await createToken({ email: "admin@example.test" });
    const response = await app.fetch(
      new Request("https://api.example.test/api/v1/admin/users", {
        headers: { Origin: env.APP_ORIGIN, Authorization: `Bearer ${token}` },
      }),
      integrationEnv,
    );
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.deepEqual(
      payload.data.items.map((profile) => profile.uid),
      ["new-student", "test-student", "older-student"],
    );
    assert.equal(payload.data.items[0].email, "new@example.test");
    assert.equal(payload.data.nextCursor, null);

    ownProfile.role = firestoreValue("student");
    const studentToken = await createToken();
    const denied = await app.fetch(
      new Request("https://api.example.test/api/v1/admin/users", {
        headers: {
          Origin: env.APP_ORIGIN,
          Authorization: `Bearer ${studentToken}`,
        },
      }),
      integrationEnv,
    );
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).error.code, "PERMISSION_DENIED");
    assert.equal(listRequests, 1, "a non-admin must not list profiles");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("allows admins to delete student auth accounts and profiles while protecting admins and self", async () => {
  const serviceAccount = await generateKeyPair("RS256");
  const privateKeyPem = await exportPKCS8(serviceAccount.privateKey);
  const integrationEnv = {
    ...env,
    ADMIN_EMAILS: "admin@example.test",
    FIREBASE_SERVICE_ACCOUNT_EMAIL:
      "campus-vault-worker@campus-vault-test.iam.gserviceaccount.com",
    FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: privateKeyPem,
  };
  const createdAt = "2026-12-01T10:00:00.000Z";
  const makeProfile = (uid, email, role) => ({
    uid: firestoreValue(uid),
    fullName: firestoreValue(`${role} user`),
    email: firestoreValue(email),
    departmentId: firestoreValue("geology"),
    level: firestoreValue(300),
    role: firestoreValue(role),
    isActive: firestoreValue(true),
    emailVerified: firestoreValue(true),
    createdAt: { timestampValue: createdAt },
    updatedAt: { timestampValue: createdAt },
  });
  const profiles = new Map([
    ["admin-id", makeProfile("admin-id", "admin@example.test", "admin")],
    ["student-id", makeProfile("student-id", "student@example.test", "student")],
    ["other-admin", makeProfile("other-admin", "other-admin@example.test", "admin")],
  ]);
  const authDeletions = [];
  const firestoreDeletions = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "oauth2.googleapis.com") {
      return Response.json({
        access_token: "test-google-access-token",
        expires_in: 3600,
        token_type: "Bearer",
      });
    }
    if (url.hostname === "firestore.googleapis.com") {
      const profileMatch = url.pathname.match(/\/documents\/users\/([^/]+)$/);
      if (profileMatch && init.method === "DELETE") {
        firestoreDeletions.push(decodeURIComponent(profileMatch[1]));
        return new Response(null, { status: 200 });
      }
      if (profileMatch) {
        const fields = profiles.get(decodeURIComponent(profileMatch[1]));
        return fields
          ? Response.json({ fields })
          : Response.json({ error: { status: "NOT_FOUND" } }, { status: 404 });
      }
      throw new Error(`Unexpected Firestore request: ${url.pathname}`);
    }
    if (url.hostname === "identitytoolkit.googleapis.com") {
      assert.equal(url.pathname, `/v1/projects/${projectId}/accounts:delete`);
      assert.equal(init.method, "POST");
      authDeletions.push(JSON.parse(String(init.body)).localId);
      return Response.json({});
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  const app = createWorker(keySet);
  const adminToken = await createToken({
    email: "admin@example.test",
    sub: "admin-id",
  });
  const studentToken = await createToken({
    email: "student@example.test",
    sub: "student-id",
  });
  const deleteRequest = (uid, token) => new Request(
    `https://api.example.test/api/v1/admin/users/${encodeURIComponent(uid)}`,
    {
      method: "DELETE",
      headers: {
        Origin: env.APP_ORIGIN,
        Authorization: `Bearer ${token}`,
      },
    },
  );

  try {
    const deleted = await app.fetch(
      deleteRequest("student-id", adminToken),
      integrationEnv,
    );
    assert.equal(deleted.status, 200);
    assert.deepEqual((await deleted.json()).data, {
      uid: "student-id",
      deleted: true,
    });
    assert.deepEqual(authDeletions, ["student-id"]);
    assert.deepEqual(firestoreDeletions, ["student-id"]);

    const selfDelete = await app.fetch(
      deleteRequest("admin-id", adminToken),
      integrationEnv,
    );
    assert.equal(selfDelete.status, 409);
    assert.equal((await selfDelete.json()).error.code, "SELF_DELETE_NOT_ALLOWED");

    const adminDelete = await app.fetch(
      deleteRequest("other-admin", adminToken),
      integrationEnv,
    );
    assert.equal(adminDelete.status, 409);
    assert.equal((await adminDelete.json()).error.code, "ADMIN_DELETE_NOT_ALLOWED");

    const denied = await app.fetch(
      deleteRequest("other-admin", studentToken),
      integrationEnv,
    );
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).error.code, "PERMISSION_DENIED");
    assert.deepEqual(authDeletions, ["student-id"]);
    assert.deepEqual(firestoreDeletions, ["student-id"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("does not remove a signup profile when Firebase account deletion fails", async () => {
  const serviceAccount = await generateKeyPair("RS256");
  const privateKeyPem = await exportPKCS8(serviceAccount.privateKey);
  const integrationEnv = {
    ...env,
    ADMIN_EMAILS: "admin@example.test",
    FIREBASE_SERVICE_ACCOUNT_EMAIL:
      "campus-vault-worker@campus-vault-test.iam.gserviceaccount.com",
    FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: privateKeyPem,
  };
  const createdAt = "2026-12-01T10:00:00.000Z";
  const profileFields = (uid, email, role) => ({
    uid: firestoreValue(uid),
    fullName: firestoreValue("Test User"),
    email: firestoreValue(email),
    departmentId: firestoreValue("geology"),
    level: firestoreValue(300),
    role: firestoreValue(role),
    isActive: firestoreValue(true),
    emailVerified: firestoreValue(true),
    createdAt: { timestampValue: createdAt },
    updatedAt: { timestampValue: createdAt },
  });
  const profiles = new Map([
    ["admin-id", profileFields("admin-id", "admin@example.test", "admin")],
    ["student-id", profileFields("student-id", "student@example.test", "student")],
  ]);
  let firestoreDeleteRequests = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "oauth2.googleapis.com") {
      return Response.json({
        access_token: "test-google-access-token",
        expires_in: 3600,
        token_type: "Bearer",
      });
    }
    if (url.hostname === "firestore.googleapis.com") {
      const match = url.pathname.match(/\/documents\/users\/([^/]+)$/);
      if (match && init.method === "DELETE") {
        firestoreDeleteRequests += 1;
        return new Response(null, { status: 200 });
      }
      const fields = match ? profiles.get(decodeURIComponent(match[1])) : undefined;
      return fields
        ? Response.json({ fields })
        : Response.json({ error: { status: "NOT_FOUND" } }, { status: 404 });
    }
    if (url.hostname === "identitytoolkit.googleapis.com") {
      return Response.json({ error: { message: "PERMISSION_DENIED" } }, { status: 403 });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    const response = await createWorker(keySet).fetch(
      new Request("https://api.example.test/api/v1/admin/users/student-id", {
        method: "DELETE",
        headers: {
          Origin: env.APP_ORIGIN,
          Authorization: `Bearer ${await createToken({
            email: "admin@example.test",
            sub: "admin-id",
          })}`,
        },
      }),
      integrationEnv,
    );
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, "AUTH_USER_DELETE_FAILED");
    assert.equal(firestoreDeleteRequests, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("publishes unique courses for admins and rejects duplicates and non-admins", async () => {
  const serviceAccount = await generateKeyPair("RS256");
  const privateKeyPem = await exportPKCS8(serviceAccount.privateKey);
  const integrationEnv = {
    ...env,
    FIREBASE_SERVICE_ACCOUNT_EMAIL:
      "campus-vault-worker@campus-vault-test.iam.gserviceaccount.com",
    FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: privateKeyPem,
  };
  const createdAt = "2026-12-01T10:00:00.000Z";
  const profileFields = {
    uid: firestoreValue("test-student"),
    fullName: firestoreValue("Admin User"),
    email: firestoreValue("admin@example.test"),
    departmentId: firestoreValue("geology"),
    level: firestoreValue(300),
    role: firestoreValue("admin"),
    isActive: firestoreValue(true),
    emailVerified: firestoreValue(true),
    createdAt: { timestampValue: createdAt },
    updatedAt: { timestampValue: createdAt },
  };
  const courseDocuments = new Map();
  const originalFetch = globalThis.fetch;
  let createRequests = 0;
  let listRequests = 0;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "oauth2.googleapis.com") {
      return Response.json({
        access_token: "test-google-access-token",
        expires_in: 3600,
        token_type: "Bearer",
      });
    }
    if (url.pathname.endsWith("/documents/users/test-student")) {
      return Response.json({ fields: profileFields });
    }
    if (
      url.pathname.endsWith("/documents/courses") &&
      (init.method ?? "GET") === "GET"
    ) {
      listRequests += 1;
      return Response.json({
        documents: [...courseDocuments.entries()].map(([id, fields]) => ({
          name: `projects/${projectId}/databases/(default)/documents/courses/${id}`,
          fields,
        })),
      });
    }
    if (url.pathname.endsWith("/documents/courses") && init.method === "POST") {
      createRequests += 1;
      const id = url.searchParams.get("documentId");
      assert.equal(id, "gly-101");
      const fields = JSON.parse(String(init.body)).fields;
      courseDocuments.set(id, fields);
      return Response.json({ fields }, { status: 200 });
    }
    throw new Error(`Unexpected Firestore request: ${url.pathname}`);
  };

  try {
    const app = createWorker(keySet);
    const token = await createToken({ email: "admin@example.test" });
    const request = (body, authorization = token) =>
      new Request("https://api.example.test/api/v1/admin/courses", {
        method: "POST",
        headers: {
          Origin: env.APP_ORIGIN,
          Authorization: `Bearer ${authorization}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
    const body = {
      code: "GLY 101",
      title: "Introduction to Geology",
      level: 100,
      semester: "first",
    };
    const response = await app.fetch(request(body), integrationEnv);
    assert.equal(response.status, 201);
    const payload = await response.json();
    assert.equal(payload.data.id, "gly-101");
    assert.equal(payload.data.status, "published");
    assert.equal(payload.data.level, 100);
    assert.equal(courseDocuments.get("gly-101").code.stringValue, "GLY 101");
    assert.equal(courseDocuments.get("gly-101").isActive.booleanValue, true);

    const duplicate = await app.fetch(request(body), integrationEnv);
    assert.equal(duplicate.status, 409);
    assert.equal((await duplicate.json()).error.code, "CONFLICT");
    assert.equal(createRequests, 1);

    const injectedRole = await app.fetch(
      request({ ...body, role: "admin" }),
      integrationEnv,
    );
    assert.equal(injectedRole.status, 422);

    profileFields.role = firestoreValue("student");
    const studentToken = await createToken();
    const denied = await app.fetch(request(body, studentToken), integrationEnv);
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).error.code, "PERMISSION_DENIED");
    assert.equal(
      listRequests,
      2,
      "a non-admin must not query or create courses",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects unsupported departments and methods for the course index", async () => {
  const unknownDepartment = await worker.fetch(
    new Request(
      "https://api.example.test/api/v1/courses?departmentId=chemistry",
      {
        headers: { Origin: env.APP_ORIGIN },
      },
    ),
    env,
  );
  assert.equal(unknownDepartment.status, 404);
  assert.equal(
    (await unknownDepartment.json()).error.code,
    "DEPARTMENT_NOT_FOUND",
  );

  const unsupportedMethod = await worker.fetch(
    new Request("https://api.example.test/api/v1/courses", {
      method: "POST",
      headers: { Origin: env.APP_ORIGIN },
    }),
    env,
  );
  assert.equal(unsupportedMethod.status, 405);
  assert.equal(
    (await unsupportedMethod.json()).error.code,
    "METHOD_NOT_ALLOWED",
  );
});

test("requires authentication for academic profile updates and rejects unsupported methods", async () => {
  const patchResponse = await worker.fetch(
    new Request("https://api.example.test/api/v1/auth/profile", {
      method: "PATCH",
      headers: { Origin: env.APP_ORIGIN, "Content-Type": "application/json" },
      body: JSON.stringify({ departmentId: null, level: 300 }),
    }),
    env,
  );
  assert.equal(patchResponse.status, 401);
  assert.equal((await patchResponse.json()).error.code, "AUTH_REQUIRED");

  const getResponse = await worker.fetch(
    new Request("https://api.example.test/api/v1/auth/profile", {
      method: "GET",
      headers: { Origin: env.APP_ORIGIN },
    }),
    env,
  );
  assert.equal(getResponse.status, 405);
});

test("creates, reads, and updates a profile through authenticated Firestore routes", async () => {
  const serviceAccount = await generateKeyPair("RS256");
  const privateKeyPem = await exportPKCS8(serviceAccount.privateKey);
  const integrationEnv = {
    ...env,
    FIREBASE_SERVICE_ACCOUNT_EMAIL:
      "campus-vault-worker@campus-vault-test.iam.gserviceaccount.com",
    FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: privateKeyPem,
  };
  const app = createWorker(keySet);
  const documents = new Map();
  const firestoreRequests = [];
  const originalFetch = globalThis.fetch;

  function makeFirestoreDocument(uid, fields) {
    return {
      name: `projects/${projectId}/databases/(default)/documents/users/${uid}`,
      fields,
    };
  }

  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "oauth2.googleapis.com") {
      return Response.json({
        access_token: "test-google-access-token",
        expires_in: 3600,
        token_type: "Bearer",
      });
    }

    assert.equal(url.hostname, "firestore.googleapis.com");
    assert.equal(
      new Headers(init.headers).get("Authorization"),
      "Bearer test-google-access-token",
    );
    firestoreRequests.push({
      url,
      method: init.method ?? "GET",
      body: init.body,
    });

    const profilePath = url.pathname.match(/\/documents\/users(?:\/([^/]+))?$/);
    assert.ok(profilePath, `Unexpected Firestore path: ${url.pathname}`);
    const uid = profilePath[1] ? decodeURIComponent(profilePath[1]) : null;

    if ((init.method ?? "GET") === "GET") {
      const document = documents.get(uid);
      return document
        ? Response.json(makeFirestoreDocument(uid, document))
        : Response.json({ error: { status: "NOT_FOUND" } }, { status: 404 });
    }

    if (init.method === "POST") {
      const documentId = url.searchParams.get("documentId");
      assert.equal(documentId, "test-student");
      const body = JSON.parse(String(init.body));
      documents.set(documentId, body.fields);
      return Response.json(makeFirestoreDocument(documentId, body.fields), {
        status: 200,
      });
    }

    if (init.method === "PATCH") {
      assert.equal(url.searchParams.get("currentDocument.exists"), "true");
      assert.deepEqual(url.searchParams.getAll("updateMask.fieldPaths"), [
        "departmentId",
        "level",
        "updatedAt",
      ]);
      assert.ok(
        documents.has(uid),
        "profile update must not create a missing document",
      );
      const body = JSON.parse(String(init.body));
      assert.deepEqual(Object.keys(body.fields).sort(), [
        "departmentId",
        "level",
        "updatedAt",
      ]);
      documents.set(uid, { ...documents.get(uid), ...body.fields });
      return Response.json(makeFirestoreDocument(uid, documents.get(uid)));
    }

    throw new Error(`Unexpected Firestore method: ${init.method}`);
  };

  try {
    const token = await createToken();
    const request = (path, method, body) =>
      new Request(`https://api.example.test${path}`, {
        method,
        headers: {
          Origin: env.APP_ORIGIN,
          Authorization: `Bearer ${token}`,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });

    const rejectedCreate = await app.fetch(
      request("/api/v1/auth/profile", "POST", {
        fullName: "Test Student",
        role: "admin",
      }),
      integrationEnv,
    );
    assert.equal(rejectedCreate.status, 422);
    assert.equal(firestoreRequests.length, 0);

    const createResponse = await app.fetch(
      request("/api/v1/auth/profile", "POST", { fullName: "Test Student" }),
      integrationEnv,
    );
    assert.equal(createResponse.status, 201);
    const created = await createResponse.json();
    assert.equal(created.data.profile.role, "student");
    assert.equal(created.data.profile.level, null);
    assert.equal(created.data.profile.departmentId, null);
    assert.equal(documents.get("test-student").role.stringValue, "student");

    const duplicateCreateResponse = await app.fetch(
      request("/api/v1/auth/profile", "POST", {
        fullName: "Different Client Name",
      }),
      integrationEnv,
    );
    assert.equal(duplicateCreateResponse.status, 200);
    const duplicateProfile = await duplicateCreateResponse.json();
    assert.equal(duplicateProfile.data.profile.fullName, "Test Student");
    assert.equal(
      firestoreRequests.filter(({ method }) => method === "POST").length,
      1,
    );

    const sessionResponse = await app.fetch(
      request("/api/v1/auth/session", "GET"),
      integrationEnv,
    );
    assert.equal(sessionResponse.status, 200);
    assert.equal(
      (await sessionResponse.json()).data.profile.uid,
      "test-student",
    );

    const tamperedUpdateResponse = await app.fetch(
      request("/api/v1/auth/profile", "PATCH", {
        departmentId: "geology",
        level: 400,
        role: "admin",
      }),
      integrationEnv,
    );
    assert.equal(tamperedUpdateResponse.status, 422);

    const otherEmailToken = await createToken({
      email: "different@example.test",
    });
    const mismatchedEmailResponse = await app.fetch(
      new Request("https://api.example.test/api/v1/auth/profile", {
        method: "PATCH",
        headers: {
          Origin: env.APP_ORIGIN,
          Authorization: `Bearer ${otherEmailToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ departmentId: "geology", level: 400 }),
      }),
      integrationEnv,
    );
    assert.equal(mismatchedEmailResponse.status, 409);
    assert.equal(
      (await mismatchedEmailResponse.json()).error.code,
      "PROFILE_EMAIL_MISMATCH",
    );

    const updateResponse = await app.fetch(
      request("/api/v1/auth/profile", "PATCH", {
        departmentId: "geology",
        level: 400,
      }),
      integrationEnv,
    );
    assert.equal(updateResponse.status, 200);
    const updated = await updateResponse.json();
    assert.equal(updated.data.profile.departmentId, "geology");
    assert.equal(updated.data.profile.level, 400);
    assert.equal(updated.data.profile.role, "student");
    assert.equal(documents.get("test-student").role.stringValue, "student");
    assert.equal(
      firestoreRequests.filter(({ method }) => method === "POST").length,
      1,
    );
    assert.equal(
      firestoreRequests.filter(({ method }) => method === "PATCH").length,
      1,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("lists indexed resources with saved metadata and keeps legacy storage files available", async () => {
  const serviceAccount = await generateKeyPair("RS256");
  const privateKeyPem = await exportPKCS8(serviceAccount.privateKey);
  const integrationEnv = {
    ...env,
    FIREBASE_SERVICE_ACCOUNT_EMAIL:
      "campus-vault-worker@campus-vault-test.iam.gserviceaccount.com",
    FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: privateKeyPem,
    SUPABASE_URL: "https://storage.example.test",
    SUPABASE_SERVICE_ROLE_KEY: "test-storage-key",
    SUPABASE_STORAGE_BUCKET: "campus-vault-resources",
  };
  const app = createWorker(keySet);
  const createdAt = "2026-03-01T10:00:00.000Z";

  function makeResourceDocument(id, values) {
    return {
      name: `projects/${projectId}/databases/(default)/documents/resources/${id}`,
      fields: {
        title: firestoreValue(values.title),
        description: firestoreValue(values.description),
        departmentId: firestoreValue("geology"),
        courseId: firestoreValue(values.courseId),
        level: firestoreValue(values.level),
        semester: firestoreValue(values.semester),
        academicSessionId: firestoreValue(values.academicSessionId),
        resourceType: firestoreValue(values.resourceType),
        fileName: firestoreValue(values.fileName),
        storageKey: firestoreValue(values.storageKey),
        fileType: firestoreValue("application/pdf"),
        fileSize: firestoreValue(values.fileSize),
        uploadedBy: firestoreValue("test-admin"),
        approvalStatus: firestoreValue(values.approvalStatus),
        approvedBy: firestoreValue("test-admin"),
        approvedAt: { timestampValue: createdAt },
        downloadCount: firestoreValue(0),
        createdAt: { timestampValue: createdAt },
        updatedAt: { timestampValue: createdAt },
      },
    };
  }

  const level100Key = "resources/100/GLY-104/lesson-one.pdf";
  const level400Key = "resources/400/GLY-404/past-question.pdf";
  const pendingKey = "resources/200/GLY-204/draft.pdf";
  const imageKey = "resource-legacy-GLY419-page1.jpg";
  const resources = [
    makeResourceDocument("resource-100", {
      title: "GLY 104 Lecture One",
      description: "First-year lecture notes.",
      courseId: "gly-104",
      level: 100,
      semester: "second",
      academicSessionId: "2026/2027",
      resourceType: "lecture-note",
      fileName: "lesson-one.pdf",
      storageKey: level100Key,
      fileSize: 1024,
      approvalStatus: "approved",
    }),
    makeResourceDocument("resource-400", {
      title: "GLY 404 Past Questions",
      description: "Final-year past questions.",
      courseId: "gly-404",
      level: 400,
      semester: "first",
      academicSessionId: "2025/2026",
      resourceType: "past-question",
      fileName: "past-question.pdf",
      storageKey: level400Key,
      fileSize: 2048,
      approvalStatus: "approved",
    }),
    makeResourceDocument("resource-pending", {
      title: "Unapproved draft",
      description: "",
      courseId: "gly-204",
      level: 200,
      semester: "first",
      academicSessionId: "2026/2027",
      resourceType: "study-material",
      fileName: "draft.pdf",
      storageKey: pendingKey,
      fileSize: 512,
      approvalStatus: "pending",
    }),
  ];
  const storageObjects = [
    { name: level100Key, created_at: createdAt, metadata: { size: 1024 } },
    { name: level400Key, created_at: createdAt, metadata: { size: 2048 } },
    { name: pendingKey, created_at: createdAt, metadata: { size: 512 } },
    {
      name: "300lv PQ_2025.pdf",
      created_at: createdAt,
      metadata: { size: 4096 },
    },
    { name: imageKey, created_at: createdAt, metadata: { size: 654321 } },
  ];
  const profileFields = {
    uid: firestoreValue("test-student"),
    fullName: firestoreValue("Test Student"),
    email: firestoreValue("student@example.test"),
    departmentId: firestoreValue("geology"),
    level: firestoreValue(300),
    role: firestoreValue("student"),
    isActive: firestoreValue(true),
    emailVerified: firestoreValue(true),
    createdAt: { timestampValue: createdAt },
    updatedAt: { timestampValue: createdAt },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "oauth2.googleapis.com") {
      return Response.json({
        access_token: "test-google-access-token",
        expires_in: 3600,
        token_type: "Bearer",
      });
    }
    if (url.hostname === "firestore.googleapis.com") {
      assert.equal(
        new Headers(init.headers).get("Authorization"),
        "Bearer test-google-access-token",
      );
      if (url.pathname.endsWith("/documents/users/test-student")) {
        return Response.json({ fields: profileFields });
      }
      if (url.pathname.endsWith("/documents/resources")) {
        return Response.json({ documents: resources });
      }
      throw new Error(`Unexpected Firestore path: ${url.pathname}`);
    }
    if (url.hostname === "storage.example.test") {
      assert.equal(
        url.pathname,
        "/storage/v1/object/list/campus-vault-resources",
      );
      return Response.json(storageObjects);
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    const token = await createToken();
    const response = await app.fetch(
      new Request("https://api.example.test/api/v1/resources", {
        headers: { Origin: env.APP_ORIGIN, Authorization: `Bearer ${token}` },
      }),
      integrationEnv,
    );
    assert.equal(response.status, 200);
    const payload = await response.json();
    const items = payload.data.items;
    assert.equal(items.length, 4);

    const level100 = items.find((item) => item.id === "resource-100");
    assert.equal(level100.level, 100);
    assert.equal(level100.semester, "second");
    assert.equal(level100.academicSessionId, "2026/2027");
    assert.equal(level100.resourceType, "lecture-note");
    assert.equal(level100.courseId, "gly-104");
    assert.equal(level100.storageKey, level100Key);

    const level400 = items.find((item) => item.id === "resource-400");
    assert.equal(level400.level, 400);
    assert.equal(level400.semester, "first");
    assert.equal(level400.academicSessionId, "2025/2026");
    assert.equal(level400.resourceType, "past-question");

    const legacy = items.find((item) => item.id === "300lv PQ_2025.pdf");
    assert.equal(legacy.level, 300);
    assert.equal(legacy.semester, "first");
    assert.equal(legacy.academicSessionId, "2025/2026");
    assert.equal(legacy.resourceType, "past-question");
    const legacyImage = items.find((item) => item.storageKey === imageKey);
    assert.equal(legacyImage.fileType, "image/jpeg");
    assert.equal(legacyImage.fileSize, 654321);
    assert.equal(
      items.some((item) => item.storageKey === pendingKey),
      false,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("creates signed direct-upload URLs for admin PDFs and images up to 50 MB", async () => {
  const serviceAccount = await generateKeyPair("RS256");
  const privateKeyPem = await exportPKCS8(serviceAccount.privateKey);
  const integrationEnv = {
    ...env,
    FIREBASE_SERVICE_ACCOUNT_EMAIL:
      "campus-vault-worker@campus-vault-test.iam.gserviceaccount.com",
    FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: privateKeyPem,
    SUPABASE_URL: "https://storage.example.test",
    SUPABASE_SERVICE_ROLE_KEY: "test-storage-key",
    SUPABASE_STORAGE_BUCKET: "campus-vault-resources",
  };
  const app = createWorker(keySet);
  const createdAt = "2026-03-01T10:00:00.000Z";
  const profileFields = {
    uid: firestoreValue("test-student"),
    fullName: firestoreValue("Test Admin"),
    email: firestoreValue("admin@example.test"),
    departmentId: firestoreValue("geology"),
    level: firestoreValue(300),
    role: firestoreValue("admin"),
    isActive: firestoreValue(true),
    emailVerified: firestoreValue(true),
    createdAt: { timestampValue: createdAt },
    updatedAt: { timestampValue: createdAt },
  };
  let resourceFields;
  let storageSignRequests = 0;
  let resourceCreateRequests = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "oauth2.googleapis.com") {
      return Response.json({
        access_token: "test-google-access-token",
        expires_in: 3600,
        token_type: "Bearer",
      });
    }
    if (url.hostname === "firestore.googleapis.com") {
      assert.equal(
        new Headers(init.headers).get("Authorization"),
        "Bearer test-google-access-token",
      );
      if (url.pathname.endsWith("/documents/users/test-student")) {
        return Response.json({ fields: profileFields });
      }
      if (
        url.pathname.endsWith("/documents/resources") &&
        init.method === "POST"
      ) {
        resourceCreateRequests += 1;
        const body = JSON.parse(String(init.body));
        resourceFields = body.fields;
        return Response.json({ fields: body.fields });
      }
      throw new Error(`Unexpected Firestore request: ${url.pathname}`);
    }
    if (url.hostname === "storage.example.test") {
      assert.equal(init.method, "POST");
      assert.equal(
        new Headers(init.headers).get("Authorization"),
        "Bearer test-storage-key",
      );
      storageSignRequests += 1;
      return Response.json({
        url: `${url.pathname.replace("/storage/v1", "")}?token=test-upload-token`,
      });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    const token = await createToken({ email: "admin@example.test" });
    const request = (
      fileSize,
      fileName = "GLY 316 past questions.pdf",
      fileType = "application/pdf",
    ) =>
      new Request(
        "https://api.example.test/api/v1/admin/resources/upload-intent",
        {
          method: "POST",
          headers: {
            Origin: env.APP_ORIGIN,
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            title: "GLY 316 Past Questions",
            description: "",
            courseId: "gly-316",
            level: 300,
            semester: "second",
            academicSessionId: "2026/2027",
            resourceType: "past-question",
            fileName,
            fileSize,
            fileType,
          }),
        },
      );

    const response = await app.fetch(request(45 * 1024 * 1024), integrationEnv);
    assert.equal(response.status, 201);
    const payload = await response.json();
    assert.equal(payload.data.approvalStatus, "approved");
    assert.ok(payload.data.storageKey.endsWith("-GLY-316-past-questions.pdf"));
    assert.equal(
      resourceFields.fileSize.integerValue,
      String(45 * 1024 * 1024),
    );
    assert.equal(
      resourceFields.storageKey.stringValue,
      payload.data.storageKey,
    );
    assert.equal(resourceFields.approvalStatus.stringValue, "approved");

    const uploadUrl = new URL(payload.data.uploadUrl);
    assert.equal(uploadUrl.hostname, "storage.example.test");
    assert.equal(uploadUrl.searchParams.get("token"), "test-upload-token");
    assert.ok(
      uploadUrl.pathname.includes(
        "/storage/v1/object/upload/sign/campus-vault-resources/",
      ),
    );
    assert.equal(storageSignRequests, 1);
    assert.equal(resourceCreateRequests, 1);

    const imageResponse = await app.fetch(
      request(1_200_000, "GLY 419 Study Note page 1.jpg", "image/jpeg"),
      integrationEnv,
    );
    assert.equal(imageResponse.status, 201);
    assert.equal(resourceFields.fileType.stringValue, "image/jpeg");
    assert.equal(
      resourceFields.fileName.stringValue,
      "GLY 419 Study Note page 1.jpg",
    );
    assert.equal(storageSignRequests, 2);
    assert.equal(resourceCreateRequests, 2);

    const mismatchedTypeResponse = await app.fetch(
      request(1000, "GLY 419 Study Note page 2.png", "image/jpeg"),
      integrationEnv,
    );
    assert.equal(mismatchedTypeResponse.status, 422);
    assert.equal(
      (await mismatchedTypeResponse.json()).error.code,
      "VALIDATION_ERROR",
    );
    assert.equal(storageSignRequests, 2);
    assert.equal(resourceCreateRequests, 2);

    profileFields.role = firestoreValue("student");
    const nonAdminResponse = await app.fetch(
      request(45 * 1024 * 1024),
      integrationEnv,
    );
    assert.equal(nonAdminResponse.status, 403);
    assert.equal(
      (await nonAdminResponse.json()).error.code,
      "PERMISSION_DENIED",
    );
    assert.equal(storageSignRequests, 2);
    assert.equal(resourceCreateRequests, 2);

    profileFields.role = firestoreValue("admin");
    const oversizedResponse = await app.fetch(
      request(50 * 1024 * 1024 + 1),
      integrationEnv,
    );
    assert.equal(oversizedResponse.status, 422);
    assert.equal((await oversizedResponse.json()).error.code, "FILE_TOO_LARGE");
    assert.equal(storageSignRequests, 2);
    assert.equal(resourceCreateRequests, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("deletes an admin resource from storage and Firestore, and denies non-admins", async () => {
  const serviceAccount = await generateKeyPair("RS256");
  const privateKeyPem = await exportPKCS8(serviceAccount.privateKey);
  const integrationEnv = {
    ...env,
    FIREBASE_SERVICE_ACCOUNT_EMAIL:
      "campus-vault-worker@campus-vault-test.iam.gserviceaccount.com",
    FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: privateKeyPem,
    SUPABASE_URL: "https://storage.example.test",
    SUPABASE_SERVICE_ROLE_KEY: "test-storage-key",
    SUPABASE_STORAGE_BUCKET: "campus-vault-resources",
  };
  const app = createWorker(keySet);
  const resourceId = "c65a8a99-4c0c-4caa-a9b2-6dca3e6d4081";
  const storageKey = `resource-${resourceId}-duplicate.pdf`;
  const createdAt = "2026-03-01T10:00:00.000Z";
  const profileFields = {
    uid: firestoreValue("test-student"),
    fullName: firestoreValue("Test Admin"),
    email: firestoreValue("admin@example.test"),
    departmentId: firestoreValue("geology"),
    level: firestoreValue(300),
    role: firestoreValue("admin"),
    isActive: firestoreValue(true),
    emailVerified: firestoreValue(true),
    createdAt: { timestampValue: createdAt },
    updatedAt: { timestampValue: createdAt },
  };
  const resourceFields = { storageKey: firestoreValue(storageKey) };
  const deletionOrder = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "oauth2.googleapis.com") {
      return Response.json({
        access_token: "test-google-access-token",
        expires_in: 3600,
        token_type: "Bearer",
      });
    }
    if (url.hostname === "firestore.googleapis.com") {
      const path = url.pathname;
      if (path.endsWith("/documents/users/test-student")) {
        return Response.json({ fields: profileFields });
      }
      if (
        path.endsWith(`/documents/resources/${resourceId}`) &&
        (init.method ?? "GET") === "GET"
      ) {
        return Response.json({ fields: resourceFields });
      }
      if (
        path.endsWith(`/documents/resources/${resourceId}`) &&
        init.method === "DELETE"
      ) {
        deletionOrder.push("firestore");
        return new Response(null, { status: 200 });
      }
      throw new Error(`Unexpected Firestore request: ${path}`);
    }
    if (url.hostname === "storage.example.test") {
      assert.equal(init.method, "DELETE");
      assert.equal(
        new Headers(init.headers).get("Authorization"),
        "Bearer test-storage-key",
      );
      assert.deepEqual(JSON.parse(String(init.body)), {
        prefixes: [storageKey],
      });
      deletionOrder.push("storage");
      return Response.json({ message: "deleted" });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    const token = await createToken({ email: "admin@example.test" });
    const request = () =>
      new Request(
        `https://api.example.test/api/v1/admin/resources/${resourceId}`,
        {
          method: "DELETE",
          headers: {
            Origin: env.APP_ORIGIN,
            Authorization: `Bearer ${token}`,
          },
        },
      );

    const response = await app.fetch(request(), integrationEnv);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      success: true,
      data: { id: resourceId, deleted: true },
    });
    assert.deepEqual(deletionOrder, ["storage", "firestore"]);

    profileFields.role = firestoreValue("student");
    const nonAdminResponse = await app.fetch(request(), integrationEnv);
    assert.equal(nonAdminResponse.status, 403);
    assert.equal(
      (await nonAdminResponse.json()).error.code,
      "PERMISSION_DENIED",
    );
    assert.deepEqual(deletionOrder, ["storage", "firestore"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("updates metadata for an unindexed legacy image without replacing its stored file", async () => {
  const serviceAccount = await generateKeyPair("RS256");
  const privateKeyPem = await exportPKCS8(serviceAccount.privateKey);
  const integrationEnv = {
    ...env,
    FIREBASE_SERVICE_ACCOUNT_EMAIL:
      "campus-vault-worker@campus-vault-test.iam.gserviceaccount.com",
    FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: privateKeyPem,
    SUPABASE_URL: "https://storage.example.test",
    SUPABASE_SERVICE_ROLE_KEY: "test-storage-key",
    SUPABASE_STORAGE_BUCKET: "campus-vault-resources",
  };
  const app = createWorker(keySet);
  const createdAt = "2026-03-01T10:00:00.000Z";
  const profileFields = {
    uid: firestoreValue("test-student"),
    fullName: firestoreValue("Test Admin"),
    email: firestoreValue("admin@example.test"),
    departmentId: firestoreValue("geology"),
    level: firestoreValue(300),
    role: firestoreValue("admin"),
    isActive: firestoreValue(true),
    emailVerified: firestoreValue(true),
    createdAt: { timestampValue: createdAt },
    updatedAt: { timestampValue: createdAt },
  };
  const storageKey = "legacy/GLY 419 page 1.jpg";
  let createdFields;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "oauth2.googleapis.com") {
      return Response.json({
        access_token: "test-google-access-token",
        expires_in: 3600,
        token_type: "Bearer",
      });
    }
    if (url.hostname === "firestore.googleapis.com") {
      if (url.pathname.endsWith("/documents/users/test-student")) {
        return Response.json({ fields: profileFields });
      }
      if (
        url.pathname.endsWith("/documents/resources") &&
        init.method === "POST"
      ) {
        createdFields = JSON.parse(String(init.body)).fields;
        return Response.json({ fields: createdFields });
      }
      if (url.pathname.endsWith("/documents/resources")) {
        return Response.json({ documents: [] });
      }
      throw new Error(`Unexpected Firestore request: ${url.pathname}`);
    }
    if (url.hostname === "storage.example.test") {
      assert.equal(init.method, "POST");
      assert.ok(url.pathname.endsWith("/object/list/campus-vault-resources"));
      return Response.json([
        {
          name: storageKey,
          metadata: { size: 345678 },
          created_at: createdAt,
        },
      ]);
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    const token = await createToken({ email: "admin@example.test" });
    const response = await app.fetch(
      new Request(
        `https://api.example.test/api/v1/admin/resources/${encodeURIComponent(storageKey)}`,
        {
          method: "PATCH",
          headers: {
            Origin: env.APP_ORIGIN,
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            title: "GLY 419 Study Note - Page 1",
            description: "First page of the study note.",
            courseId: "GLY 419 Study Note",
            level: 400,
            semester: "first",
            academicSessionId: "2026/2027",
            resourceType: "study-material",
          }),
        },
      ),
      integrationEnv,
    );

    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.data.storageKey, storageKey);
    assert.equal(payload.data.updated, true);
    assert.equal(createdFields.fileType.stringValue, "image/jpeg");
    assert.equal(createdFields.fileSize.integerValue, "345678");
    assert.equal(createdFields.courseId.stringValue, "GLY 419 Study Note");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("creates signed download grants instead of proxying resource bytes through the Worker", async () => {
  const serviceAccount = await generateKeyPair("RS256");
  const privateKeyPem = await exportPKCS8(serviceAccount.privateKey);
  const integrationEnv = {
    ...env,
    FIREBASE_SERVICE_ACCOUNT_EMAIL:
      "campus-vault-worker@campus-vault-test.iam.gserviceaccount.com",
    FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: privateKeyPem,
    SUPABASE_URL: "https://storage.example.test",
    SUPABASE_SERVICE_ROLE_KEY: "test-storage-key",
    SUPABASE_STORAGE_BUCKET: "campus-vault-resources",
  };
  const app = createWorker(keySet);
  const createdAt = "2026-03-01T10:00:00.000Z";
  const profileFields = {
    uid: firestoreValue("test-student"),
    fullName: firestoreValue("Test Student"),
    email: firestoreValue("student@example.test"),
    departmentId: firestoreValue("geology"),
    level: firestoreValue(300),
    role: firestoreValue("student"),
    isActive: firestoreValue(true),
    emailVerified: firestoreValue(true),
    createdAt: { timestampValue: createdAt },
    updatedAt: { timestampValue: createdAt },
  };
  let signRequestBody;
  let storageGetRequests = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "oauth2.googleapis.com") {
      return Response.json({
        access_token: "test-google-access-token",
        expires_in: 3600,
        token_type: "Bearer",
      });
    }
    if (url.hostname === "firestore.googleapis.com") {
      if (url.pathname.endsWith("/documents/users/test-student")) {
        return Response.json({ fields: profileFields });
      }
      throw new Error(`Unexpected Firestore request: ${url.pathname}`);
    }
    if (url.hostname === "storage.example.test") {
      if (!init.method || init.method === "GET") {
        storageGetRequests += 1;
        return new Response("PDF bytes", {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        });
      }
      assert.equal(init.method, "POST");
      assert.ok(url.pathname.includes("/object/sign/campus-vault-resources/"));
      signRequestBody = JSON.parse(String(init.body));
      return Response.json({
        signedURL: `${url.pathname.replace("/storage/v1", "")}?token=test-download-token`,
      });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    const token = await createToken();
    const storageKey = "resource-test-id-400-lvl-pq.pdf";
    const response = await app.fetch(
      new Request(
        `https://api.example.test/api/v1/resources/${encodeURIComponent(storageKey)}/download`,
        {
          method: "POST",
          headers: {
            Origin: env.APP_ORIGIN,
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ fileName: "400 lvl pq.pdf" }),
        },
      ),
      integrationEnv,
    );

    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.data.kind, "download");
    assert.equal(
      new URL(payload.data.url).searchParams.get("download"),
      "400 lvl pq.pdf",
    );
    assert.deepEqual(signRequestBody, {
      expiresIn: 300,
      download: "400 lvl pq.pdf",
    });
    assert.equal(storageGetRequests, 0);

    const legacyResponse = await app.fetch(
      new Request(
        `https://api.example.test/api/v1/resources/${encodeURIComponent(storageKey)}/download`,
        {
          headers: {
            Origin: env.APP_ORIGIN,
            Authorization: `Bearer ${token}`,
          },
        },
      ),
      integrationEnv,
    );
    assert.equal(legacyResponse.status, 200);
    assert.equal(
      legacyResponse.headers.get("Content-Disposition"),
      'attachment; filename="resource-test-id-400-lvl-pq.pdf"',
    );
    assert.equal(await legacyResponse.text(), "PDF bytes");
    assert.equal(storageGetRequests, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("allows admins to delete an unindexed legacy resource by its verified storage key", async () => {
  const serviceAccount = await generateKeyPair("RS256");
  const privateKeyPem = await exportPKCS8(serviceAccount.privateKey);
  const integrationEnv = {
    ...env,
    FIREBASE_SERVICE_ACCOUNT_EMAIL:
      "campus-vault-worker@campus-vault-test.iam.gserviceaccount.com",
    FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: privateKeyPem,
    SUPABASE_URL: "https://storage.example.test",
    SUPABASE_SERVICE_ROLE_KEY: "test-storage-key",
    SUPABASE_STORAGE_BUCKET: "campus-vault-resources",
  };
  const app = createWorker(keySet);
  const createdAt = "2026-03-01T10:00:00.000Z";
  const profileFields = {
    uid: firestoreValue("test-student"),
    fullName: firestoreValue("Test Admin"),
    email: firestoreValue("admin@example.test"),
    departmentId: firestoreValue("geology"),
    level: firestoreValue(300),
    role: firestoreValue("admin"),
    isActive: firestoreValue(true),
    emailVerified: firestoreValue(true),
    createdAt: { timestampValue: createdAt },
    updatedAt: { timestampValue: createdAt },
  };
  const storageKey = "legacy/GLY 305 duplicate.pdf";
  let storageDeleted = false;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "oauth2.googleapis.com") {
      return Response.json({
        access_token: "test-google-access-token",
        expires_in: 3600,
        token_type: "Bearer",
      });
    }
    if (url.hostname === "firestore.googleapis.com") {
      if (url.pathname.endsWith("/documents/users/test-student")) {
        return Response.json({ fields: profileFields });
      }
      if (url.pathname.endsWith("/documents/resources")) {
        return Response.json({ documents: [] });
      }
      throw new Error(`Unexpected Firestore request: ${url.pathname}`);
    }
    if (url.hostname === "storage.example.test") {
      if (url.pathname.endsWith("/object/list/campus-vault-resources")) {
        return Response.json([
          {
            name: storageKey,
            metadata: { size: 1234 },
            created_at: createdAt,
          },
        ]);
      }
      if (url.pathname.endsWith("/object/campus-vault-resources")) {
        assert.equal(init.method, "DELETE");
        assert.deepEqual(JSON.parse(String(init.body)), {
          prefixes: [storageKey],
        });
        storageDeleted = true;
        return Response.json({ message: "deleted" });
      }
      throw new Error(`Unexpected storage request: ${url.pathname}`);
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    const token = await createToken({ email: "admin@example.test" });
    const response = await app.fetch(
      new Request(
        `https://api.example.test/api/v1/admin/resources/${encodeURIComponent(storageKey)}`,
        {
          method: "DELETE",
          headers: {
            Origin: env.APP_ORIGIN,
            Authorization: `Bearer ${token}`,
          },
        },
      ),
      integrationEnv,
    );

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      success: true,
      data: { id: storageKey, deleted: true },
    });
    assert.equal(storageDeleted, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
