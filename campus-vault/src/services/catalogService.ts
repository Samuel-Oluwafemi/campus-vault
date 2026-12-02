import { z } from "zod";
import { publicApiRequest } from "@/services/apiClient";

export const courseSchema = z.object({
  id: z.string().min(1),
  departmentId: z.literal("geology"),
  code: z.string().min(1),
  title: z.string().nullable(),
  level: z.union([z.literal(100), z.literal(200), z.literal(300), z.literal(400), z.literal(500)]),
  semester: z.string().nullable(),
  status: z.enum(["provisional", "published"]),
  levelInferred: z.boolean(),
  sourceFiles: z.array(z.string()),
  resourcesAvailable: z.boolean().optional().default(false),
});

const catalogResponseSchema = z.object({
  departmentId: z.literal("geology"),
  status: z.enum(["provisional", "mixed"]),
  courses: z.array(courseSchema),
  unassignedPastQuestionReferences: z.array(z.string().min(1)),
});

export type CatalogCourse = z.infer<typeof courseSchema>;

export async function getGeologyCourseCatalog(signal?: AbortSignal) {
  return publicApiRequest(
    "/courses?departmentId=geology",
    catalogResponseSchema,
    { signal },
  );
}
