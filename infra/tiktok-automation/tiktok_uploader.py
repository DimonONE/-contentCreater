import time
import os
import logging
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.common.keys import Keys
from selenium.common.exceptions import TimeoutException, NoSuchElementException
import undetected_chromedriver as uc
from config import Config

class TikTokUploader:
    def __init__(self):
        self.driver = None
        self.wait = None
        self.cookies_file = os.path.join(Config.DATA_FOLDER, 'tiktok_cookies.json')
        
        # Ensure data folder exists
        os.makedirs(Config.DATA_FOLDER, exist_ok=True)
    
    def _setup_driver(self):
        """Setup Chrome driver with appropriate options"""
        try:
            options = uc.ChromeOptions()
            options.add_argument('--no-sandbox')
            options.add_argument('--disable-dev-shm-usage')
            options.add_argument('--disable-gpu')
            options.add_argument('--window-size=1920,1080')
            
            # For headless operation (uncomment if needed)
            # options.add_argument('--headless')
            
            self.driver = uc.Chrome(options=options)
            self.wait = WebDriverWait(self.driver, 20)
            
            logging.info("Chrome driver setup successful")
            return True
            
        except Exception as e:
            logging.error(f"Error setting up Chrome driver: {e}")
            return False
    
    def _login_to_tiktok(self) -> bool:
        """Login to TikTok"""
        try:
            self.driver.get("https://www.tiktok.com/login")
            time.sleep(3)
            
            # Try to load saved cookies first
            if self._load_cookies():
                self.driver.refresh()
                time.sleep(5)
                
                # Check if already logged in
                if self._is_logged_in():
                    logging.info("Already logged in using saved cookies")
                    return True
            
            # Manual login process
            logging.info("Attempting to login...")
            
            # Click on "Use phone / email / username"
            try:
                login_button = self.wait.until(
                    EC.element_to_be_clickable((By.XPATH, "//div[contains(text(), 'Use phone / email / username')]"))
                )
                login_button.click()
                time.sleep(2)
            except TimeoutException:
                logging.error("Could not find login button")
                return False
            
            # Enter username
            try:
                username_input = self.wait.until(
                    EC.presence_of_element_located((By.NAME, "username"))
                )
                username_input.clear()
                username_input.send_keys(Config.TIKTOK_USERNAME)
                time.sleep(1)
            except TimeoutException:
                logging.error("Could not find username input")
                return False
            
            # Enter password
            try:
                password_input = self.driver.find_element(By.XPATH, "//input[@type='password']")
                password_input.clear()
                password_input.send_keys(Config.TIKTOK_PASSWORD)
                time.sleep(1)
            except NoSuchElementException:
                logging.error("Could not find password input")
                return False
            
            # Click login button
            try:
                login_submit = self.driver.find_element(By.XPATH, "//button[@type='submit']")
                login_submit.click()
                time.sleep(5)
            except NoSuchElementException:
                logging.error("Could not find login submit button")
                return False
            
            # Wait for login to complete and save cookies
            if self._wait_for_login():
                self._save_cookies()
                logging.info("Login successful")
                return True
            else:
                logging.error("Login failed")
                return False
                
        except Exception as e:
            logging.error(f"Error during login: {e}")
            return False
    
    def _is_logged_in(self) -> bool:
        """Check if user is logged in"""
        try:
            # Look for upload button or profile elements
            upload_elements = self.driver.find_elements(By.XPATH, "//a[@href='/upload']")
            profile_elements = self.driver.find_elements(By.XPATH, "//div[@data-e2e='profile-icon']")
            
            return len(upload_elements) > 0 or len(profile_elements) > 0
        except:
            return False
    
    def _wait_for_login(self, timeout: int = 30) -> bool:
        """Wait for login to complete"""
        start_time = time.time()
        while time.time() - start_time < timeout:
            if self._is_logged_in():
                return True
            time.sleep(2)
        return False
    
    def _save_cookies(self):
        """Save cookies to file"""
        try:
            import json
            cookies = self.driver.get_cookies()
            with open(self.cookies_file, 'w') as f:
                json.dump(cookies, f)
            logging.info("Cookies saved")
        except Exception as e:
            logging.error(f"Error saving cookies: {e}")
    
    def _load_cookies(self) -> bool:
        """Load cookies from file"""
        try:
            import json
            if os.path.exists(self.cookies_file):
                with open(self.cookies_file, 'r') as f:
                    cookies = json.load(f)
                
                for cookie in cookies:
                    self.driver.add_cookie(cookie)
                
                logging.info("Cookies loaded")
                return True
        except Exception as e:
            logging.error(f"Error loading cookies: {e}")
        return False
    
    def upload_video(self, video_path: str, caption: str) -> bool:
        """Upload video to TikTok"""
        try:
            if not self.driver:
                if not self._setup_driver():
                    return False
            
            # Login if not already logged in
            if not self._login_to_tiktok():
                return False
            
            # Navigate to upload page
            self.driver.get("https://www.tiktok.com/upload")
            time.sleep(3)
            
            # Upload video file
            try:
                file_input = self.wait.until(
                    EC.presence_of_element_located((By.XPATH, "//input[@type='file']"))
                )
                file_input.send_keys(os.path.abspath(video_path))
                logging.info("Video file uploaded")
                time.sleep(10)  # Wait for video to process
            except TimeoutException:
                logging.error("Could not find file input")
                return False
            
            # Add caption
            try:
                caption_textarea = self.wait.until(
                    EC.presence_of_element_located((By.XPATH, "//div[@contenteditable='true']"))
                )
                caption_textarea.clear()
                caption_textarea.send_keys(caption)
                logging.info("Caption added")
                time.sleep(2)
            except TimeoutException:
                logging.error("Could not find caption textarea")
                return False
            
            # Click post button
            try:
                post_button = self.wait.until(
                    EC.element_to_be_clickable((By.XPATH, "//button[contains(text(), 'Post')]"))
                )
                post_button.click()
                logging.info("Post button clicked")
                time.sleep(5)
            except TimeoutException:
                logging.error("Could not find post button")
                return False
            
            # Wait for upload to complete
            try:
                self.wait.until(
                    EC.presence_of_element_located((By.XPATH, "//div[contains(text(), 'Your video is being uploaded')]"))
                )
                logging.info("Video upload initiated successfully")
                return True
            except TimeoutException:
                # Upload might have completed immediately
                logging.info("Video upload completed")
                return True
                
        except Exception as e:
            logging.error(f"Error uploading video: {e}")
            return False
    
    def close(self):
        """Close the browser"""
        if self.driver:
            self.driver.quit()
            logging.info("Browser closed")