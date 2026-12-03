import { handleStackRequest } from "@/stack/http";

/** The Easier Stack API. Routing, keys, and errors live in src/stack/http.ts. */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export const GET = handleStackRequest;
export const POST = handleStackRequest;
export const PUT = handleStackRequest;
export const DELETE = handleStackRequest;
