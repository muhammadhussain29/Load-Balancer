import axios, { AxiosError, InternalAxiosRequestConfig } from "axios";
import { redirectToLogin } from "@/lib/auth/SessionProvider";

/**
 * Base URL for the Load Balancer backend API.
 * Defaults to '/api' so requests route through the Next.js Backend-for-Frontend (BFF),
 * securely injecting administrative credentials on the server side without leaking them
 * into client JavaScript bundles.
 */
const BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL || "/api";

export const axiosInstance = axios.create({
  baseURL: BASE_URL,
  timeout: 10000,
  headers: {
    "Content-Type": "application/json",
    Accept: "application/json",
  },
});

// Request interceptor: Inject tracing headers
axiosInstance.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    // Add custom client-side identification header
    config.headers.set("x-client", "load-balancer-dashboard");
    return config;
  },
  (error: AxiosError) => {
    return Promise.reject(error);
  }
);

// Response interceptor: Uniform error handling
axiosInstance.interceptors.response.use(
  (response) => {
    return response;
  },
  (error: AxiosError) => {
    // Session expired or revoked: go to the sign-in page
    if (error.response?.status === 401) redirectToLogin();
    // Standardize error messaging
    const message =
      (error.response?.data as { message?: string })?.message ||
      error.message ||
      "An unexpected network error occurred";

    console.error(`[API Error] ${error.config?.url}:`, message);
    return Promise.reject(new Error(message));
  }
);

export default axiosInstance;
