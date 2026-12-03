// Montagem dos serviços com os repositórios do Prisma. Fica fora de services/ para os testes unitários não
// carregarem o Prisma, e é por aqui que http/ chega aos dados: exporte serviços, nunca um repositório.
import { attachmentRepository } from './repositories/attachment-repository'
import { pingDatabase } from './repositories/prisma'
import { replyRepository } from './repositories/reply-repository'
import { statsRepository } from './repositories/stats-repository'
import { ticketRepository } from './repositories/ticket-repository'
import { userRepository } from './repositories/user-repository'
import { AttachmentService } from './services/attachment-service'
import { AuthService } from './services/auth-service'
import { StatsService } from './services/stats-service'
import { TicketService } from './services/ticket-service'

export const authService = new AuthService(userRepository)
export const ticketService = new TicketService(ticketRepository, replyRepository)
export const attachmentService = new AttachmentService(attachmentRepository, ticketService)
export const statsService = new StatsService(statsRepository)
export const healthService = { checkDatabase: () => pingDatabase() }
