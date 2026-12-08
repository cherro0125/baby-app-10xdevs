package com.babytrack.devauth

import com.babytrack.contraction.ContractionRepository
import com.babytrack.feeding.FeedingRepository
import com.babytrack.feeding.MilkType
import com.babytrack.partner.PartnerService
import com.babytrack.sleep.SleepRepository
import com.babytrack.sleep.SleepType
import com.babytrack.user.User
import com.babytrack.user.UserRepository
import com.fasterxml.jackson.databind.ObjectMapper
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.http.MediaType
import org.springframework.test.context.ActiveProfiles
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import org.springframework.test.web.servlet.MockMvc
import org.springframework.test.web.servlet.get
import org.springframework.test.web.servlet.post
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.support.TransactionTemplate
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import java.time.Instant
import java.util.UUID

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("dev")
@Testcontainers
class DevAuthControllerTest {

    companion object {
        @Container
        val postgres: PostgreSQLContainer<*> = PostgreSQLContainer("postgres:15-alpine")
            .withDatabaseName("babytrack")
            .withUsername("babytrack")
            .withPassword("babytrack")

        @DynamicPropertySource
        @JvmStatic
        fun registerProperties(registry: DynamicPropertyRegistry) {
            registry.add("spring.datasource.url", postgres::getJdbcUrl)
            registry.add("spring.datasource.username", postgres::getUsername)
            registry.add("spring.datasource.password", postgres::getPassword)
            registry.add("app.jwt.secret") { "test-secret-minimum-32-chars-for-hs256" }
        }
    }

    @Autowired
    private lateinit var mockMvc: MockMvc

    @Autowired
    private lateinit var objectMapper: ObjectMapper

    @Autowired
    private lateinit var userRepository: UserRepository

    @Autowired
    private lateinit var feedingRepository: FeedingRepository

    @Autowired
    private lateinit var sleepRepository: SleepRepository

    @Autowired
    private lateinit var contractionRepository: ContractionRepository

    @Autowired
    private lateinit var partnerService: PartnerService

    @Autowired
    private lateinit var transactionManager: PlatformTransactionManager

    private fun login(account: String, reset: Boolean = false): Pair<String, UUID> {
        val body = mockMvc.post("/api/auth/dev-login") {
            contentType = MediaType.APPLICATION_JSON
            content = """{"account":"$account","reset":$reset}"""
        }.andExpect {
            status { isOk() }
        }.andReturn().response.contentAsString
        val json = objectMapper.readTree(body)
        return json["token"].asText() to UUID.fromString(json["user"]["id"].asText())
    }

    /** One feeding, sleep and contraction for the user. */
    private fun addEntries(userId: UUID) {
        val startedAt = Instant.parse("2026-12-08T10:00:00Z")
        val endedAt = startedAt.plusSeconds(600)
        // The native inserts need a transaction, as in the services
        TransactionTemplate(transactionManager).executeWithoutResult {
            feedingRepository.insertIfAbsent(
                UUID.randomUUID(), userId, MilkType.BREAST.name, startedAt, endedAt, 10, null, null, startedAt,
            )
            sleepRepository.insertIfAbsent(
                UUID.randomUUID(), userId, SleepType.NAP.name, startedAt, endedAt, 10, null, startedAt,
            )
            contractionRepository.insertIfAbsent(UUID.randomUUID(), userId, startedAt, endedAt, 600, null, null, startedAt)
        }
    }

    private fun entryCounts(userId: UUID): List<Int> = listOf(
        feedingRepository.findTop200ByUserIdOrderByStartedAtDesc(userId).size,
        sleepRepository.findTop200ByUserIdOrderByStartedAtDesc(userId).size,
        contractionRepository.findTop200ByUserIdOrderByStartedAtDesc(userId).size,
    )

    @Test
    fun `login returns a working token for the test account`() {
        val (token, _) = login("A")

        mockMvc.get("/api/feedings/shared") {
            header("Authorization", "Bearer $token")
        }.andExpect {
            status { isOk() }
        }
    }

    @Test
    fun `repeated logins reuse the test users and link them as partners`() {
        val (_, a1) = login("A")
        val (_, a2) = login("A")
        val (_, b) = login("B")

        assertEquals(a1, a2)
        assertEquals(b, partnerService.getPartnerId(a1))
        assertEquals(a1, partnerService.getPartnerId(b))
        assertEquals("E2E A", userRepository.findById(a1).orElseThrow().displayName)
    }

    @Test
    fun `reset deletes only the test accounts' entries`() {
        val (_, a) = login("A")
        val (_, b) = login("B")
        val real = userRepository.save(User(googleSub = "real-${UUID.randomUUID()}", email = "real@example.com"))
        addEntries(a)
        addEntries(b)
        addEntries(real.id)

        login("A", reset = true)

        assertEquals(listOf(0, 0, 0), entryCounts(a))
        assertEquals(listOf(0, 0, 0), entryCounts(b))
        assertEquals(listOf(1, 1, 1), entryCounts(real.id))
    }

    @Test
    fun `an account other than A or B is rejected`() {
        mockMvc.post("/api/auth/dev-login") {
            contentType = MediaType.APPLICATION_JSON
            content = """{"account":"C"}"""
        }.andExpect {
            status { isBadRequest() }
        }
    }
}
