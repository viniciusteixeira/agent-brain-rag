import { defineConfig } from "vitest/config";

// "forks": cada arquivo de teste num processo, para o teste do painel poder trocar de pasta (process.chdir).
export default defineConfig({ test: { pool: "forks" } });
