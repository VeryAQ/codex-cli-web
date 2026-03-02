export class JsonlDecoder {
  private buffer = "";

  push(chunk: string | Buffer): unknown[] {
    this.buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");

    const out: unknown[] = [];
    while (true) {
      const newlineIndex = this.buffer.indexOf("\n");
      if (newlineIndex === -1) break;

      const line = this.buffer.slice(0, newlineIndex);
      this.buffer = this.buffer.slice(newlineIndex + 1);

      if (!line.trim()) continue;
      out.push(JSON.parse(line));
    }
    return out;
  }
}

