// Middleware áp dụng cho mọi API.

import { NextResponse, type NextRequest } from "next/server";

/** Cho phep app React Native (origin khac) goi API cua Next.js. */
export function middleware(request: NextRequest) {
  if (request.method === "OPTIONS") {
    return new NextResponse(null, { status: 204, headers: corsHeaders() });
  }

  const response = NextResponse.next();
  for (const [key, value] of Object.entries(corsHeaders())) {
    response.headers.set(key, value);
  }
  return response;
}

/** Header cho phép ứng dụng di động gọi API khác nguồn. */
function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  };
}

/** Chỉ chạy middleware cho đường dẫn /api. */
export const config = {
  matcher: "/api/:path*",
};
