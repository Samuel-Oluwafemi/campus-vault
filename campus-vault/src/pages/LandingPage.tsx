import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import SiteHeader from "@/components/layout/SiteHeader";
import { Link } from "react-router-dom";
import { useAuthUser } from "@/hooks/useAuthUser";
import SiteFooter from "@/components/layout/SiteFooter";
import {
  pageMotionVariants,
  revealMotionVariants,
  staggerItemMotionVariants,
  staggerMotionVariants,
} from "@/components/motion/variants";

const resourceTypes = [
  {
    number: "01",
    title: "Lecture notes",
    detail: "Keep course material together.",
  },
  {
    number: "02",
    title: "Past questions",
    detail: "Prepare with relevant examples.",
  },
  {
    number: "03",
    title: "Handouts & tests",
    detail: "Find supporting study materials.",
  },
];

const libraryDemoStages = [
  "department",
  "level",
  "course",
  "materials",
  "resource",
  "preview",
  "download",
];
const HOME_INTRO_STORAGE_KEY = "campus-vault.home-intro.seen";

function shouldShowHomeIntro() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function")
    return false;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    return false;

  try {
    return window.localStorage.getItem(HOME_INTRO_STORAGE_KEY) !== "true";
  } catch (error) {
    console.error(
      "[Campus Vault] Home intro preference could not be read.",
      error,
    );
    return true;
  }
}

const steps = [
  {
    number: "01",
    title: "Find your course",
    description:
      "Browse materials through the department, level, semester and course they belong to.",
  },
  {
    number: "02",
    title: "Study with confidence",
    description:
      "Preview and download approved resources, with their type and academic session clearly shown.",
  },
  {
    number: "03",
    title: "Contribute for review",
    description:
      "Share permitted materials with the community. A submission stays private until it is reviewed.",
  },
];

export default function LandingPage() {
  const auth = useAuthUser();
  const [activeDemoStep, setActiveDemoStep] = useState(0);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(
    () =>
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [showHomeIntro, setShowHomeIntro] = useState(shouldShowHomeIntro);
  const authenticatedAction =
    auth.status === "loading"
      ? null
      : auth.status === "signedIn"
        ? auth.user.emailVerified
          ? { href: "/library", label: "Open the library" }
          : { href: "/verify-email", label: "Verify your email" }
        : { href: "/register", label: "Get started" };

  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updatePreference = () => setPrefersReducedMotion(mediaQuery.matches);

    mediaQuery.addEventListener("change", updatePreference);
    return () => mediaQuery.removeEventListener("change", updatePreference);
  }, []);

  useEffect(() => {
    if (!showHomeIntro) return;

    try {
      window.localStorage.setItem(HOME_INTRO_STORAGE_KEY, "true");
    } catch (error) {
      console.error(
        "[Campus Vault] Home intro preference could not be saved.",
        error,
      );
    }
  }, [showHomeIntro]);

  useEffect(() => {
    if (prefersReducedMotion) setShowHomeIntro(false);
  }, [prefersReducedMotion]);

  useEffect(() => {
    if (prefersReducedMotion) return undefined;

    const intervalId = window.setInterval(() => {
      setActiveDemoStep(
        (currentStep) => (currentStep + 1) % libraryDemoStages.length,
      );
    }, 2400);

    return () => window.clearInterval(intervalId);
  }, [prefersReducedMotion]);

  return (
    <div id="top" className="site-shell">
      <AnimatePresence>
        {showHomeIntro && (
          <motion.div
            className="home-intro"
            aria-hidden="true"
            initial={{ opacity: 1 }}
            animate={{ opacity: 1 }}
            exit={{
              opacity: 0,
              transition: { duration: 0.38, ease: "easeInOut" },
            }}
          >
            <motion.div
              className="home-intro__brand"
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: [0, 1, 1, 0], y: [24, 0, 0, -54] }}
              transition={{
                duration: 1.55,
                times: [0, 0.22, 0.68, 1],
                ease: [0.22, 1, 0.36, 1],
              }}
              onAnimationComplete={() => setShowHomeIntro(false)}
            >
              <img src="/campus-vault-icon.svg" alt="" />
              <span>Campus Vault</span>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      <SiteHeader />

      <main>
        <motion.section
          className="hero page-width"
          aria-labelledby="hero-title"
          variants={pageMotionVariants}
          initial="hidden"
          animate="visible"
        >
          <div className="hero-copy">
            <p className="eyebrow">
              <span className="eyebrow-dot" /> A shared library for student
              learning
            </p>
            <h1 id="hero-title">
              Good study resources should be <em>easy to find.</em>
            </h1>
            <p className="hero-description">
              Campus Vault is being built to bring lecture notes, past questions
              and other permitted study materials into one organised academic
              library.
            </p>
            <div className="hero-actions">
              {authenticatedAction ? (
                <Link
                  className="button button-primary"
                  to={authenticatedAction.href}
                >
                  {authenticatedAction.label} <span aria-hidden="true">→</span>
                </Link>
              ) : (
                <span
                  className="button button-primary hero-auth-loading"
                  role="status"
                >
                  Checking account…
                </span>
              )}
              <Link className="text-link" to="/library">
                About the library <span aria-hidden="true">→</span>
              </Link>
            </div>
            <div className="hero-note">
              <span className="note-icon" aria-hidden="true">
                ✓
              </span>
              <span>Free student access is a core product principle.</span>
            </div>
          </div>

          <div
            className="hero-visual"
            role="group"
            aria-label="Preview: choose Geology, select the 300 level, open GLY 314, then preview or download a material."
          >
            <div className="visual-topline">
              <span className="visual-label">A clearer way to study</span>
              <span className="visual-status">
                <span /> Designed around courses
              </span>
            </div>
            <div className="library-card">
              <div className="library-card-heading">
                <div>
                  <span className="card-kicker">YOUR ACADEMIC LIBRARY</span>
                  <h2>Resources with context.</h2>
                </div>
                <span className="book-mark" aria-hidden="true">
                  ⌂
                </span>
              </div>
              <div className="academic-path" aria-label="Academic organisation">
                <span
                  className={
                    activeDemoStep === 0
                      ? "is-current"
                      : activeDemoStep > 0
                        ? "is-complete"
                        : ""
                  }
                >
                  <small>Department</small>
                  <strong>Geology</strong>
                </span>
                <b aria-hidden="true">›</b>
                <span
                  className={
                    activeDemoStep === 1
                      ? "is-current"
                      : activeDemoStep > 1
                        ? "is-complete"
                        : ""
                  }
                >
                  <small>Level</small>
                  <strong>300 level</strong>
                </span>
                <b aria-hidden="true">›</b>
                <span
                  className={
                    activeDemoStep === 2
                      ? "is-current"
                      : activeDemoStep > 2
                        ? "is-complete"
                        : ""
                  }
                >
                  <small>Course</small>
                  <strong>GLY 314</strong>
                </span>
              </div>
              <div className="visual-divider" />
              <div
                className={`demo-course-row ${activeDemoStep >= 2 ? "is-visible" : ""} ${activeDemoStep === 2 ? "is-current" : activeDemoStep > 2 ? "is-complete" : ""}`}
              >
                <span>COURSE MATERIALS</span>
                <strong>GLY 314</strong>
              </div>
              <p className="visual-section-title">
                Materials, thoughtfully organised
              </p>
              <div
                className={`resource-preview-list ${activeDemoStep >= 3 ? "is-visible" : ""}`}
              >
                {resourceTypes.map((resource) => (
                  <div
                    className={`resource-preview ${activeDemoStep >= 4 && resource.number === "01" ? "is-current" : ""}`}
                    key={resource.number}
                  >
                    <span className="resource-number">{resource.number}</span>
                    <span className="resource-copy">
                      <strong>{resource.title}</strong>
                      <small>{resource.detail}</small>
                    </span>
                    {activeDemoStep >= 4 && resource.number === "01" ? (
                      <span
                        className="resource-demo-actions"
                        aria-hidden="true"
                      >
                        <span>Preview</span>
                        <span>Download</span>
                      </span>
                    ) : (
                      <span className="resource-arrow" aria-hidden="true">
                        ↗
                      </span>
                    )}
                  </div>
                ))}
              </div>
              {activeDemoStep === 5 && (
                <div className="demo-file-preview" aria-hidden="true">
                  <div className="demo-file-preview-heading">
                    <span>GLY 314 Lecture Note.pdf</span>
                    <span>×</span>
                  </div>
                  <div className="demo-pdf-sheet">
                    <strong>Lecture Notes</strong>
                    <span className="demo-pdf-line demo-pdf-line-short" />
                    <span className="demo-pdf-line" />
                    <span className="demo-pdf-line" />
                    <span className="demo-pdf-line demo-pdf-line-mid" />
                    <span className="demo-pdf-line" />
                    <span className="demo-pdf-line demo-pdf-line-short" />
                    <small>Page 1 of 12</small>
                  </div>
                </div>
              )}
              {activeDemoStep === 6 && (
                <div className="demo-download-toast" aria-hidden="true">
                  <span className="demo-download-check">✓</span>
                  <span>
                    <strong>Download started</strong>
                    <small>GLY 314 Lecture Note.pdf</small>
                  </span>
                </div>
              )}
              <div
                className="demo-cursor"
                data-step={activeDemoStep}
                aria-hidden="true"
              >
                <svg width="18" height="21" viewBox="0 0 18 21" fill="none">
                  <path
                    d="M2 1.5v15l4-3.7 3.2 6 2.5-1.3-3.1-5.7h5.1L2 1.5Z"
                    fill="#1D2B40"
                    stroke="white"
                    strokeWidth="1.3"
                    strokeLinejoin="round"
                  />
                </svg>
                <span className="demo-cursor-ripple" key={activeDemoStep} />
              </div>
              <p className="preview-caption">
                Example journey: choose a department, open a course, then view
                its materials.
              </p>
            </div>
          </div>
        </motion.section>

        <motion.section
          className="catalog-teaser page-width"
          id="library"
          aria-labelledby="catalog-title"
          variants={revealMotionVariants}
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true, amount: 0.2 }}
        >
          <div className="catalog-teaser-copy">
            <p className="eyebrow">THE ACADEMIC LIBRARY</p>
            <h2 id="catalog-title">A clearer home for course materials.</h2>
            <p>
              Browse the separate library page for resource filters and the
              provisional Geology course index. Approved materials will appear
              there once the upload and review workflow is connected.
            </p>
          </div>
          <Link className="button button-primary" to="/library">
            Explore the library <span aria-hidden="true">→</span>
          </Link>
        </motion.section>

        <motion.section
          className="principles-band"
          id="principles"
          aria-label="Campus Vault principles"
          variants={revealMotionVariants}
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true, amount: 0.25 }}
        >
          <motion.div
            className="principles-inner page-width"
            variants={staggerMotionVariants}
            initial="hidden"
            whileInView="visible"
            viewport={{ once: true, amount: 0.3 }}
          >
            <p>Built around what matters</p>
            <motion.div variants={staggerItemMotionVariants}>
              <span className="principle-symbol">◎</span> Free for students
            </motion.div>
            <motion.div variants={staggerItemMotionVariants}>
              <span className="principle-symbol">▤</span> Organised for courses
            </motion.div>
            <motion.div variants={staggerItemMotionVariants}>
              <span className="principle-symbol">✓</span> Reviewed before
              publishing
            </motion.div>
          </motion.div>
        </motion.section>

        <motion.section
          className="problem-section page-width"
          id="why-library"
          variants={revealMotionVariants}
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true, amount: 0.18 }}
        >
          <div className="section-intro">
            <p className="eyebrow">THE PROBLEM WE’RE SOLVING</p>
            <h2>Useful materials shouldn’t get lost in the chat.</h2>
            <p>
              Students often rely on group messages and personal connections to
              find course materials. Campus Vault aims to make those resources
              easier to discover, understand and preserve.
            </p>
          </div>
          <motion.div
            className="problem-list"
            variants={staggerMotionVariants}
            initial="hidden"
            whileInView="visible"
            viewport={{ once: true, amount: 0.2 }}
          >
            <motion.article
              variants={staggerItemMotionVariants}
              whileHover={{ y: -3 }}
            >
              <span>01</span>
              <div>
                <h3>Scattered across groups</h3>
                <p>
                  Important files are hard to find again when they are buried in
                  old conversations.
                </p>
              </div>
            </motion.article>
            <motion.article
              variants={staggerItemMotionVariants}
              whileHover={{ y: -3 }}
            >
              <span>02</span>
              <div>
                <h3>Hard to identify</h3>
                <p>
                  Without course, semester and session details, students can’t
                  easily tell what a file covers.
                </p>
              </div>
            </motion.article>
            <motion.article
              variants={staggerItemMotionVariants}
              whileHover={{ y: -3 }}
            >
              <span>03</span>
              <div>
                <h3>Knowledge disappears</h3>
                <p>
                  A useful resource can be lost when a student leaves or a group
                  goes quiet.
                </p>
              </div>
            </motion.article>
          </motion.div>
        </motion.section>

        <motion.section
          className="workflow-section"
          id="how-it-works"
          variants={revealMotionVariants}
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true, amount: 0.16 }}
        >
          <div className="page-width workflow-inner">
            <div className="workflow-heading">
              <p className="eyebrow">A SIMPLE, TRUSTED FLOW</p>
              <h2>
                From contribution
                <br />
                to shared knowledge.
              </h2>
              <p>
                Students help the library grow. Moderation helps keep it useful
                and trustworthy.
              </p>
            </div>
            <motion.div
              className="steps-list"
              variants={staggerMotionVariants}
              initial="hidden"
              whileInView="visible"
              viewport={{ once: true, amount: 0.2 }}
            >
              {steps.map((step) => (
                <motion.article
                  className="step"
                  key={step.number}
                  variants={staggerItemMotionVariants}
                  whileHover={{ y: -3 }}
                >
                  <span className="step-number">{step.number}</span>
                  <div>
                    <h3>{step.title}</h3>
                    <p>{step.description}</p>
                  </div>
                  <span className="step-mark" aria-hidden="true">
                    ↗
                  </span>
                </motion.article>
              ))}
            </motion.div>
          </div>
        </motion.section>

        <motion.section
          className="status-section page-width"
          aria-labelledby="status-title"
          variants={revealMotionVariants}
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true, amount: 0.18 }}
        >
          <div className="status-mark" aria-hidden="true">
            i
          </div>
          <div>
            <p className="eyebrow">PROJECT STATUS</p>
            <h2 id="status-title">The foundation is taking shape.</h2>
            <p>
              Protected sign-in, verified accounts and student profiles are
              connected. The student dashboard and separate library experience
              are available. The Geology course index is provisional; approved
              course materials, uploads, and downloads are connected.
            </p>
          </div>
          <div className="status-actions">
            <Link className="text-link" to="/library">
              Explore the library <span aria-hidden="true">→</span>
            </Link>
            <a className="text-link status-link" href="#top">
              Back to top <span aria-hidden="true">↑</span>
            </a>
          </div>
        </motion.section>
      </main>

      <SiteFooter />
    </div>
  );
}
