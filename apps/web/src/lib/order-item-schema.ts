// Kiểm tra dữ liệu hàng hóa.

import { z } from "zod";
import { DIMENSIONS_REQUIRED_MESSAGE, dimensionsRequired, WEIGHT_REQUIRED_MESSAGE } from "@/lib/item-types";

/** Kiểm tra số có tối đa 2 chữ số thập phân. */
const hasAtMostTwoDecimals = (value: number): boolean => Math.abs(value * 100 - Math.round(value * 100)) < 0.000001;

/** Một mặt hàng trong đơn; dùng chung cho tạo đơn và sửa đơn. */
export const orderItemSchema = z.object({
  item_name: z.string().trim().min(1).max(200),
  item_type: z.string().trim().max(100).optional().transform((value) => value || undefined),
  quantity: z.number().int().positive().max(10000).default(1),
  weight: z.number({ required_error: WEIGHT_REQUIRED_MESSAGE, invalid_type_error: WEIGHT_REQUIRED_MESSAGE }).finite().positive(WEIGHT_REQUIRED_MESSAGE).max(10000)
    .refine(hasAtMostTwoDecimals, "Khối lượng tối đa hai chữ số thập phân"),
  length: z.number().finite().positive().max(1000).refine(hasAtMostTwoDecimals, "Kích thước tối đa hai chữ số thập phân").optional(),
  width: z.number().finite().positive().max(1000).refine(hasAtMostTwoDecimals, "Kích thước tối đa hai chữ số thập phân").optional(),
  height: z.number().finite().positive().max(1000).refine(hasAtMostTwoDecimals, "Kích thước tối đa hai chữ số thập phân").optional(),
  declared_value: z.number().finite().nonnegative().max(999999999999.99)
    .refine(hasAtMostTwoDecimals, "Giá trị khai báo tối đa hai chữ số thập phân")
    .optional(),
  note: z.string().trim().max(1000).optional().transform((value) => value || undefined),
}).superRefine((item, context) => {
  if (dimensionsRequired(item.item_type) && (!item.length || !item.width || !item.height)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["length"], message: DIMENSIONS_REQUIRED_MESSAGE });
  }
});

/** Dữ liệu một mặt hàng. */
export type OrderItemInput = z.infer<typeof orderItemSchema>;
