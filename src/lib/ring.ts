/** Fixed-capacity FIFO over parallel Float64Arrays; avoids per-sample allocation in the hot path. */
export class Ring {
  readonly cols: Float64Array[];
  private head = 0;
  size = 0;
  constructor(readonly capacity: number, columns: number) {
    this.cols = Array.from({ length: columns }, () => new Float64Array(capacity));
  }
  push(...values: number[]): void {
    for (let c = 0; c < this.cols.length; c++) this.cols[c][this.head] = values[c];
    this.head = (this.head + 1) % this.capacity;
    if (this.size < this.capacity) this.size++;
  }
  /** i = 0 is the oldest element. */
  get(col: number, i: number): number {
    return this.cols[col][(this.head - this.size + i + this.capacity) % this.capacity];
  }
  last(col: number): number { return this.get(col, this.size - 1); }
  clear(): void { this.head = 0; this.size = 0; }
}
