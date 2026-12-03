// Erro de regra de negócio com o status e o código da resposta; o errorHandler de http/ o converte em JSON.
export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message)
  }
}
