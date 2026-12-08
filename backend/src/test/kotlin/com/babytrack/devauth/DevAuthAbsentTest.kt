package com.babytrack.devauth

import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import org.springframework.beans.factory.NoSuchBeanDefinitionException
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.context.ApplicationContext
import org.springframework.http.MediaType
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import org.springframework.test.web.servlet.MockMvc
import org.springframework.test.web.servlet.post
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers

/** Without the dev profile the password-less test login must not exist, even though the whole /api/auth path is public. */
@SpringBootTest
@AutoConfigureMockMvc
@Testcontainers
class DevAuthAbsentTest {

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
            registry.add("app.google.client-id") { "test-google-client-id" }
        }
    }

    @Autowired
    private lateinit var mockMvc: MockMvc

    @Autowired
    private lateinit var context: ApplicationContext

    @Test
    fun `no dev-login beans exist outside the dev profile`() {
        assertThrows<NoSuchBeanDefinitionException> { context.getBean(DevLoginService::class.java) }
        assertThrows<NoSuchBeanDefinitionException> { context.getBean(DevAuthController::class.java) }
    }

    @Test
    fun `dev-login is not mapped outside the dev profile`() {
        mockMvc.post("/api/auth/dev-login") {
            contentType = MediaType.APPLICATION_JSON
            content = """{"account":"A","reset":true}"""
        }.andExpect {
            status { isNotFound() }
        }
    }
}
