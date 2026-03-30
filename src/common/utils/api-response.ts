export class ApiResponse<T> {
  status: string;
  data: T;
  timestamp: Date;

  constructor(data: T, status = 'success') {
    this.status = status;
    this.data = data;
    this.timestamp = new Date();
  }
}
