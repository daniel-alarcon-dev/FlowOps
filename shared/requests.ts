import { z } from "zod";
import { ESTABLISHMENTS, GLOBAL_ESTABLISHMENT, UNITS, USER_ROLES } from "./access";
import { WASTE_REASONS } from "./inventory";
import { isPhotoDataUrl, MAX_PHOTO_LENGTH } from "./photos";

const establishmentSchema = z.enum(ESTABLISHMENTS);
const adminEstablishmentSchema = z.enum([...ESTABLISHMENTS, GLOBAL_ESTABLISHMENT]);
const unitSchema = z.enum(UNITS);
const userRoleSchema = z.enum(USER_ROLES);
const requiredText = (max: number) => z.string().max(max).trim().min(1);
const optionalText = (max: number) => z.string().max(max).trim().nullable().optional();
const notes = optionalText(500);
const name = requiredText(120);
const referenceId = requiredText(80);
const email = z.string().max(254).trim().email();
const newPassword = z.string().min(8).max(200);
const maxQuantity = 1_000_000;

const establishmentOverride = { establishment: adminEstablishmentSchema.optional() };

function patchSchema<T extends z.ZodRawShape>(fields: T) {
  return z.object(fields).partial().strict().refine(
    (value) => Object.keys(value).length > 0,
    "At least one field is required",
  );
}

export const emptyBodySchema = z.object({}).strict();

export const loginSchema = z.object({
  usernameOrEmail: requiredText(254),
  password: z.string().min(1).max(200),
}).strict();

const newUserFields = {
  name,
  email,
  username: requiredText(80),
  password: newPassword,
};

export const registerUserSchema = z.object({
  ...newUserFields,
  establishment: establishmentSchema,
  phoneNumber: z.string().max(40).trim().optional().transform((value) => value || undefined),
}).strict();

export const adminCreateUserSchema = z.object({
  ...newUserFields,
  role: userRoleSchema,
  establishment: adminEstablishmentSchema,
}).strict();

export const approveUserSchema = z.object({ role: userRoleSchema }).strict();
export const updateUserSchema = patchSchema({ name, email });
export const updateUserWithRoleSchema = patchSchema({ name, email, role: userRoleSchema });

const inventoryIcon = requiredText(2_000_000).pipe(z.string().refine((value) => {
  if (/^https:\/\//i.test(value)) return value.length <= 2048 && URL.canParse(value);
  if (/^data:image\//i.test(value)) return /^data:image\/[a-z0-9.+-]+(?:;[^,\r\n]*)?,[\s\S]+$/i.test(value);
  return value.length <= 16 && !/^(?:https?|data):/i.test(value);
}, "Icon must be a short emoji or an https or data:image URL"));

const inventoryFields = {
  emoji: inventoryIcon,
  name,
  category: optionalText(80),
  quantity: z.number().nonnegative().max(maxQuantity).optional(),
  unit: unitSchema.optional(),
  costPerUnit: z.number().nonnegative().max(maxQuantity).nullable().optional(),
  minStock: z.number().nonnegative().max(maxQuantity).optional(),
  lowComment: notes,
};

export const wasteInventorySchema = z.object({
  quantity: z.number().positive().max(maxQuantity),
  reason: z.enum(WASTE_REASONS),
}).strict();

export const createInventorySchema = z.object({ ...inventoryFields, ...establishmentOverride }).strict();
export const inventoryPatchSchema = patchSchema(inventoryFields);

const equipmentFields = {
  name,
  category: optionalText(80),
  status: z.enum(["Working", "Attention", "Broken"]).optional(),
  lastIssue: notes,
  location: optionalText(120),
  notes,
};

export const createEquipmentSchema = z.object({ ...equipmentFields, ...establishmentOverride }).strict();
export const equipmentPatchSchema = patchSchema(equipmentFields);

const checklistListTypeSchema = z.enum(["opening", "shift", "closing"]);
export type ChecklistListType = z.infer<typeof checklistListTypeSchema>;

const checklistFields = {
  text: requiredText(500),
  listType: checklistListTypeSchema,
  completed: z.boolean().optional(),
  assignedTo: optionalText(120),
  notes,
};

export const createChecklistSchema = z.object({ ...checklistFields, ...establishmentOverride }).strict();
export const checklistPatchSchema = patchSchema(checklistFields);

const taskFields = {
  text: requiredText(500),
  assignedTo: name,
  completed: z.boolean().optional(),
  notes,
};

export const createTaskSchema = z.object({ ...taskFields, ...establishmentOverride }).strict();
export const taskPatchSchema = patchSchema(taskFields);

function isRealCalendarDate(value: string): boolean {
  const [yearText, monthText, dayText] = value.split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const utc = new Date(Date.UTC(year, month - 1, day));
  return utc.getUTCFullYear() === year
    && utc.getUTCMonth() === month - 1
    && utc.getUTCDate() === day;
}

const checkDateSchema = z.string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD")
  .refine(isRealCalendarDate, "Date must be a real calendar day");

export const dailyCheckQuerySchema = z.object({
  date: checkDateSchema.optional(),
}).strict();

export const createDailyCheckSchema = z.object({
  checklistItemId: referenceId,
  date: checkDateSchema,
}).strict();

const photoDataUrl = z.string().max(MAX_PHOTO_LENGTH).refine(isPhotoDataUrl, "Photo must be a base64-encoded image");

export const taskCompletionSchema = z.object({ photo: photoDataUrl }).strict();

export const createChatMessageSchema = z.object({
  text: requiredText(2_000),
  type: z.enum(["text", "action"]).optional(),
  ...establishmentOverride,
}).strict();

const optionalIsoDate = z.string().max(40).refine(
  (value) => !Number.isNaN(Date.parse(value)),
  "Date must be a valid timestamp",
).optional();

export const wasteReportQuerySchema = z.object({
  from: optionalIsoDate,
  to: optionalIsoDate,
}).strict();

const menuFields = { name, category: requiredText(80) };

export const createMenuItemSchema = z.object({ ...menuFields, ...establishmentOverride }).strict();
export const menuPatchSchema = patchSchema(menuFields);

const ingredientFields = {
  name,
  quantity: z.number().positive().max(maxQuantity),
  unit: unitSchema,
  inventoryItemId: referenceId.nullable().optional(),
  notes,
};

export const createIngredientSchema = z.object(ingredientFields).strict();
export const ingredientPatchSchema = patchSchema(ingredientFields);

const saleLineSchema = z.object({
  menuItemId: referenceId,
  quantitySold: z.number().int().positive().max(10_000),
}).strict();

const MAX_SALE_LINES = 100;
// Stop before validating individual lines when a batch is too large.
const saleLinesSchema = z.custom<z.input<typeof saleLineSchema>[]>(
  (value) => Array.isArray(value) && value.length <= MAX_SALE_LINES,
  `Expected an array of at most ${MAX_SALE_LINES} sale lines`,
).pipe(z.array(saleLineSchema).min(1).max(MAX_SALE_LINES));

const saleBatchSchema = z.object({ lines: saleLinesSchema }).strict();
export const saleRequestSchema = z.union([
  saleBatchSchema.transform(({ lines }) => lines),
  saleLineSchema.transform((line) => [line]),
]);
