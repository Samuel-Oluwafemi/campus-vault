import { z } from "zod";
import { apiRequest } from "@/services/apiClient";
import { courseSchema, type CatalogCourse } from "@/services/catalogService";
import { userProfileSchema, type UserProfile } from "@/types/profile";

const adminUsersResponseSchema = z.object({
  items: z.array(userProfileSchema),
  nextCursor: z.null(),
});
const deleteAdminUserResponseSchema = z.object({
  uid: z.string(),
  deleted: z.literal(true),
});

export type AdminCourseInput = {
  code: string;
  title: string;
  level: 100 | 200 | 300 | 400 | 500;
  semester: "first" | "second";
};

export async function publishAdminCourse(input: AdminCourseInput): Promise<CatalogCourse> {
  return apiRequest("/admin/courses", courseSchema, {
    method: "POST",
    body: input,
  });
}

export async function listAdminUsers(signal?: AbortSignal): Promise<UserProfile[]> {
  const response = await apiRequest("/admin/users", adminUsersResponseSchema, { signal });
  return response.items;
}

export async function deleteAdminUser(uid: string): Promise<void> {
  await apiRequest(`/admin/users/${encodeURIComponent(uid)}`, deleteAdminUserResponseSchema, {
    method: "DELETE",
  });
}
