import "@testing-library/jest-dom/vitest";
import { beforeEach } from "vitest";

import { setAuthForTests } from "../lib/auth";

// Tests start as a signed-in viewer; `setAuthForTests` changes that.
beforeEach(() => setAuthForTests("viewer"));
