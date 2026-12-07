import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Link, Navigate, useOutletContext } from "react-router-dom";
import { signOut } from "firebase/auth";
import { z } from "zod";
import { ApiRequestError } from "@/services/apiClient";
import { getFirebaseAuth } from "@/firebase/client";
import { getGeologyCourseCatalog, type CatalogCourse } from "@/services/catalogService";
import { deleteAdminUser, listAdminUsers, publishAdminCourse } from "@/services/adminDashboardService";
import type { UserProfile } from "@/types/profile";
import type { StudentOutletContext } from "@/components/layout/StudentLayout";
import AdminUploadPage from "@/pages/AdminUploadPage";
import {
  pageMotionVariants,
  revealMotionVariants,
  staggerItemMotionVariants,
  staggerMotionVariants,
} from "@/components/motion/variants";

type AdminSection = "overview" | "courses" | "library" | "users";

const sections: Array<{ id: AdminSection; label: string; icon: string }> = [
  { id: "overview", label: "Overview", icon: "OV" },
  { id: "courses", label: "Publish courses", icon: "CO" },
  { id: "library", label: "Library management", icon: "LB" },
  { id: "users", label: "New signups", icon: "US" },
];

const sectionContent: Record<AdminSection, { title: string; description: string }> = {
  overview: {
    title: "Admin workspace",
    description: "Manage courses, library resources, and student accounts.",
  },
  courses: {
    title: "Course catalog",
    description: "Publish new Geology courses to the student-facing catalog.",
  },
  library: {
    title: "Library management",
    description: "Publish resource PDFs and manage files already in the library.",
  },
  users: {
    title: "Recent signups",
    description: "Review the latest student accounts created on Campus Vault.",
  },
};

const courseFormSchema = z.object({
  code: z.string().trim().min(5).max(12).regex(/^GLY[\s-]*\d{2,3}$/i),
  title: z.string().trim().min(3).max(120),
  level: z.coerce.number().pipe(
    z.union([z.literal(100), z.literal(200), z.literal(300), z.literal(400), z.literal(500)]),
  ),
  semester: z.enum(["first", "second"]),
});

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleDateString();
}

function AdminOverview({ onSelect }: { onSelect: (section: AdminSection) => void }) {
  return (
    <motion.div
      className="admin-overview"
      variants={staggerMotionVariants}
      initial="hidden"
      animate="visible"
    >
      <motion.section className="admin-welcome-panel" variants={revealMotionVariants}>
        <p className="eyebrow">CAMPUS VAULT ADMIN</p>
        <h2>Everything in one place.</h2>
        <p>Choose an area to publish courses, maintain the resource library, or review the latest student signups.</p>
      </motion.section>
      <motion.div className="admin-action-grid" variants={staggerMotionVariants}>
        <motion.button
          className="admin-action-card"
          type="button"
          onClick={() => onSelect("courses")}
          variants={staggerItemMotionVariants}
          whileHover={{ y: -3 }}
          whileTap={{ scale: 0.98 }}
        >
          <span className="admin-action-card__icon" aria-hidden="true">CO</span>
          <span className="admin-action-card__copy">
            <strong>Publish courses</strong>
            <span>Add a course to the student catalog.</span>
          </span>
          <span className="admin-action-card__arrow" aria-hidden="true">→</span>
        </motion.button>
        <motion.button
          className="admin-action-card"
          type="button"
          onClick={() => onSelect("library")}
          variants={staggerItemMotionVariants}
          whileHover={{ y: -3 }}
          whileTap={{ scale: 0.98 }}
        >
          <span className="admin-action-card__icon" aria-hidden="true">LB</span>
          <span className="admin-action-card__copy">
            <strong>Library management</strong>
            <span>Upload PDFs or images and manage library resources.</span>
          </span>
          <span className="admin-action-card__arrow" aria-hidden="true">→</span>
        </motion.button>
        <motion.button
          className="admin-action-card"
          type="button"
          onClick={() => onSelect("users")}
          variants={staggerItemMotionVariants}
          whileHover={{ y: -3 }}
          whileTap={{ scale: 0.98 }}
        >
          <span className="admin-action-card__icon" aria-hidden="true">US</span>
          <span className="admin-action-card__copy">
            <strong>New signups</strong>
            <span>View the latest student accounts.</span>
          </span>
          <span className="admin-action-card__arrow" aria-hidden="true">→</span>
        </motion.button>
      </motion.div>
    </motion.div>
  );
}

function AdminCoursesPanel() {
  const [courses, setCourses] = useState<CatalogCourse[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [success, setSuccess] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadCourses = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setLoadError("");
    try {
      const catalog = await getGeologyCourseCatalog(signal);
      if (!signal?.aborted) setCourses(catalog.courses);
    } catch (error) {
      if (!signal?.aborted) {
        setLoadError(error instanceof ApiRequestError ? error.message : "The course catalog could not be loaded.");
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadCourses(controller.signal);
    return () => controller.abort();
  }, [loadCourses]);

  async function submitCourse(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError("");
    setSuccess("");
    const form = event.currentTarget;
    const parsed = courseFormSchema.safeParse(Object.fromEntries(new FormData(form)));
    if (!parsed.success) {
      setSubmitError("Enter a valid course code, title, level, and semester.");
      return;
    }

    setSubmitting(true);
    try {
      const course = await publishAdminCourse(parsed.data);
      setSuccess(`${course.code} was published to the course catalog.`);
      form.reset();
      await loadCourses();
    } catch (error) {
      setSubmitError(error instanceof ApiRequestError ? error.message : "The course could not be published.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="admin-panel-stack">
      <section className="feature-status-card admin-course-form-card" aria-labelledby="admin-course-form-heading">
        <div className="admin-resource-management__heading">
          <div>
            <p className="eyebrow">COURSE CATALOG</p>
            <h2 id="admin-course-form-heading">Publish a new course</h2>
          </div>
        </div>
        <p>New courses become available to students in the Geology course catalog.</p>
        <form className="submission-form" onSubmit={(event) => void submitCourse(event)}>
          <div className="filter-grid">
            <label>Course code<input name="code" required maxLength={12} pattern="[Gg][Ll][Yy][ -]*[0-9]{2,3}" title="Enter a Geology course code such as GLY 101" placeholder="e.g. GLY 101" /></label>
            <label>Course title<input name="title" required minLength={3} maxLength={120} placeholder="e.g. Introduction to Geology" /></label>
            <label>Level<select name="level" required defaultValue="100"><option value="100">100</option><option value="200">200</option><option value="300">300</option><option value="400">400</option><option value="500">500</option></select></label>
            <label>Semester<select name="semester" required defaultValue="first"><option value="first">First</option><option value="second">Second</option></select></label>
          </div>
          <p>Department is currently set to Geology, matching the active student catalog.</p>
          {submitError && <p className="catalog-error" role="alert">{submitError}</p>}
          {success && <p className="catalog-message" role="status">{success}</p>}
          <button className="button button-primary" type="submit" disabled={submitting}>
            {submitting ? "Publishing…" : "Publish course"}
          </button>
        </form>
      </section>

      <section className="admin-data-panel" aria-labelledby="admin-course-list-heading">
        <div className="admin-data-panel__heading">
          <div>
            <p className="eyebrow">STUDENT CATALOG</p>
            <h2 id="admin-course-list-heading">Available courses</h2>
          </div>
          <button className="button button-secondary" type="button" onClick={() => void loadCourses()} disabled={loading}>
            Refresh
          </button>
        </div>
        {loadError && <p className="catalog-error" role="alert">{loadError}</p>}
        {loading ? (
          <p className="catalog-message" role="status">Loading courses…</p>
        ) : loadError ? null : courses.length ? (
          <ul className="admin-course-list">
            {courses.map((course) => (
              <li className="admin-course-row" key={course.id}>
                <div className="admin-course-row__main">
                  <strong>{course.code}</strong>
                  <span>{course.title ?? "Course title not set"}</span>
                </div>
                <span className="admin-course-row__details">{course.level} level · {course.semester ?? "Semester not set"}</span>
                <span className={`admin-status-pill admin-status-pill--${course.status}`}>
                  {course.status === "published" ? "Published" : "Provisional"}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="catalog-message">No courses are available yet.</p>
        )}
      </section>
    </div>
  );
}

function AdminUsersPanel({ currentUid }: { currentUid: string }) {
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const [deletingUid, setDeletingUid] = useState("");

  const loadUsers = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const profiles = await listAdminUsers(signal);
      if (!signal?.aborted) setUsers(profiles);
    } catch (loadError) {
      if (!signal?.aborted) {
        setError(loadError instanceof ApiRequestError ? loadError.message : "Recent signups could not be loaded.");
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadUsers(controller.signal);
    return () => controller.abort();
  }, [loadUsers]);

  const visibleUsers = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return users;
    return users.filter((user) =>
      user.fullName.toLowerCase().includes(term) || user.email.toLowerCase().includes(term),
    );
  }, [search, users]);

  async function handleDeleteUser(user: UserProfile) {
    const confirmed = window.confirm(
      `Permanently delete ${user.fullName} (${user.email}) from Firebase Authentication and remove their signup profile? This cannot be undone.`,
    );
    if (!confirmed) return;

    setDeleteError("");
    setDeletingUid(user.uid);
    try {
      await deleteAdminUser(user.uid);
      setUsers((currentUsers) => currentUsers.filter((item) => item.uid !== user.uid));
    } catch (deleteFailure) {
      setDeleteError(
        deleteFailure instanceof ApiRequestError
          ? deleteFailure.message
          : `The account for ${user.email} could not be deleted. Refresh and try again.`,
      );
    } finally {
      setDeletingUid("");
    }
  }

  return (
    <section className="admin-data-panel" aria-labelledby="admin-user-list-heading">
      <div className="admin-data-panel__heading admin-users-heading">
        <div>
          <p className="eyebrow">ACCOUNT ACTIVITY</p>
          <h2 id="admin-user-list-heading">Latest signups</h2>
          <p>Showing up to 100 profiles, newest first.</p>
        </div>
        <div className="admin-users-actions">
          <label className="admin-search">
            <span className="sr-only">Search users</span>
            <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name or email" />
          </label>
          <button className="button button-secondary" type="button" onClick={() => void loadUsers()} disabled={loading}>
            Refresh
          </button>
        </div>
      </div>
      {error && <p className="catalog-error" role="alert">{error}</p>}
      {deleteError && <p className="catalog-error" role="alert">{deleteError}</p>}
      {loading ? (
        <p className="catalog-message" role="status">Loading signups…</p>
      ) : error ? null : visibleUsers.length ? (
        <div className="admin-table-scroll">
          <table className="admin-users-table">
            <thead>
              <tr><th>Name</th><th>Email</th><th>Academic profile</th><th>Role</th><th>Joined</th><th>Account</th><th>Action</th></tr>
            </thead>
            <tbody>
              {visibleUsers.map((user) => (
                <tr key={user.uid}>
                  <td>{user.fullName}</td>
                  <td>{user.email}</td>
                  <td>{user.level ? `${user.level} level` : "Not completed"}</td>
                  <td>{user.role}</td>
                  <td>{formatDate(user.createdAt)}</td>
                  <td>
                    <span className={`admin-status-pill ${user.isActive ? "admin-status-pill--active" : "admin-status-pill--inactive"}`}>{user.isActive ? "Active" : "Inactive"}</span>{" "}
                    <span className={`admin-status-pill ${user.emailVerified ? "admin-status-pill--published" : "admin-status-pill--provisional"}`}>{user.emailVerified ? "Verified" : "Unverified"}</span>
                  </td>
                  <td>
                    {user.role === "admin" || user.uid === currentUid ? (
                      <span className="admin-protected-user" title="Administrator accounts cannot be deleted here.">Protected</span>
                    ) : (
                      <button
                        className="button button-danger admin-user-delete"
                        type="button"
                        onClick={() => void handleDeleteUser(user)}
                        disabled={Boolean(deletingUid)}
                      >
                        {deletingUid === user.uid ? "Deleting…" : "Delete"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="catalog-message">{search ? "No accounts match your search." : "No signups found."}</p>
      )}
    </section>
  );
}

export default function AdminDashboardPage() {
  const { profile } = useOutletContext<StudentOutletContext>();
  const [activeSection, setActiveSection] = useState<AdminSection>("overview");
  const [signOutError, setSignOutError] = useState("");
  const currentSection = sectionContent[activeSection];

  if (profile.role !== "admin") return <Navigate to="/dashboard" replace />;

  async function handleSignOut() {
    setSignOutError("");
    try {
      await signOut(getFirebaseAuth());
    } catch {
      setSignOutError("Sign out could not be completed. Please try again.");
    }
  }

  return (
    <div className="admin-dashboard">
      <aside className="admin-sidebar">
        <Link className="admin-brand" to="/admin/resources">
        <img className="admin-brand__mark" src="/campus-vault-icon.svg" alt="" aria-hidden="true" />
          <span>Campus Vault<small>ADMIN</small></span>
        </Link>
        <p className="admin-sidebar__label">WORKSPACE</p>
        <nav className="admin-side-nav" aria-label="Admin sections">
          {sections.map((section) => (
            <button
              className="admin-side-nav__item"
              type="button"
              key={section.id}
              aria-current={activeSection === section.id ? "page" : undefined}
              onClick={() => setActiveSection(section.id)}
            >
              <span className="admin-side-nav__icon" aria-hidden="true">{section.icon}</span>
              <span>{section.label}</span>
            </button>
          ))}
        </nav>
        <div className="admin-sidebar__footer">
          <div className="admin-sidebar__identity">
            <span className="admin-avatar" aria-hidden="true">
              {profile.fullName.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}
            </span>
            <span><strong>{profile.fullName}</strong><small>Administrator</small></span>
          </div>
          <button className="admin-signout" type="button" onClick={() => void handleSignOut()}>Sign out</button>
          {signOutError && <p className="catalog-error" role="alert">{signOutError}</p>}
        </div>
      </aside>
      <motion.main
        className="admin-main"
        variants={pageMotionVariants}
        initial="hidden"
        animate="visible"
      >
        <header className="admin-topbar">
          <div>
            <p className="eyebrow">ADMIN WORKSPACE</p>
            <h1>{currentSection.title}</h1>
            <p>{currentSection.description}</p>
          </div>
          <span className="admin-topbar__role">Admin</span>
        </header>
        <div className="admin-content">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={activeSection}
              variants={pageMotionVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
            >
              {activeSection === "overview" && <AdminOverview onSelect={setActiveSection} />}
              {activeSection === "courses" && <AdminCoursesPanel />}
              {activeSection === "library" && <AdminUploadPage />}
              {activeSection === "users" && <AdminUsersPanel currentUid={profile.uid} />}
            </motion.div>
          </AnimatePresence>
        </div>
      </motion.main>
    </div>
  );
}
